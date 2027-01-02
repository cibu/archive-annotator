/**
 * Unit tests for Archive Annotator's modular multi-archive foundation:
 *   - src/sources/registry.js (URL canonicalization, keys, links, Google Books helper)
 *   - src/sources/iiif_parser.js (IIIF v2 & v3 parsing, Image v2/v3 maxToken, mobile cap, Commons buckets)
 *   - src/sources/ocr_providers.js (IA UTF-8 byte-offset slicing, hOCR bbox parsing, Wikisource HTML extraction)
 *   - src/permalink_v5.js (v5 ?p=~... round-trips, zero collision with v1-v4 gpura links, Unicode/cross-pane annotations)
 *   - query_parser.js (TAS multi-archive series coalescing)
 *   - src/viewer/scan_filters.js (Adjust scan sliders -> SVG filter primitives, scale-aware sharpening)
 *   - src/viewer/scan_geometry.js (page rotation: page space <-> on-screen space)
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const P = require('../query_parser.js');
const Sources = require('../src/sources/registry.js');
const Iiif = require('../src/sources/iiif_parser.js');
const Docs = require('../src/sources/document_providers.js');
const Ocr = require('../src/sources/ocr_providers.js');
const PermV5 = require('../src/permalink_v5.js');
const ContentSearch = require('../src/sources/content_search.js');
const PagefindSearch = require('../src/sources/pagefind_search.js');
const ScanFilters = require('../src/viewer/scan_filters.js');
const ScanGeo = require('../src/viewer/scan_geometry.js');
const ScrollPageTurn = require('../src/viewer/scroll_page_turn.js');
const ScriptTranslit = require('../src/viewer/script_translit.js');
const FontPicker = require('../src/ui/font_picker.js');
const MarkdownOcr = require('../src/viewer/markdown_ocr.js');

let passed = 0;
const pendingChecks = [];
function check(label, fn) {
  const res = fn();
  if (res && typeof res.then === 'function') {
    pendingChecks.push(
      res.then(() => {
        passed++;
      })
    );
  } else {
    passed++;
  }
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
  assert.equal(tueb.manifestUrl, 'https://opendigi.ub.uni-tuebingen.de/opendigi/MaI788/manifest');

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

// 5. Permalink v5 & v6 codecs and 100% backward compatibility with v1-v5 links
check('v5 and v6 permalinks round-trip IA, Wikisource, EAP, BSB, Tuebingen, generic IIIF with annotations', () => {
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
  // Frozen v5 codec still decodes bit-for-bit losslessly
  const tok5 = PermV5.encodeV5Permalink(opts, Sources);
  assert.ok(tok5.startsWith('~') && !PermV5.isV6Permalink(tok5), 'v5 token must start with ~ and not be v6');
  const dec5 = PermV5.decodeDocPermalinkAny(tok5, { sources: Sources, parser: P });
  assert.equal(dec5.version, 5);
  assert.equal(dec5.itemId, 'ia:in.ernet.dli.2015.367520');
  assert.deepEqual(dec5.viewport, { vx: 512, vy: 340 });
  assert.equal(dec5.zoom, 165);

  // Unified encoder emits tighter v6 token
  const tok = PermV5.encodeDocPermalinkAny(opts, { sources: Sources, parser: P });
  assert.ok(tok.startsWith('~') && PermV5.isV6Permalink(tok), 'unified external token must be v6');
  assert.ok(tok.length < tok5.length, `expected v6 (${tok.length}) shorter than v5 (${tok5.length})`);
  const dec = PermV5.decodeDocPermalinkAny(tok, { sources: Sources, parser: P });
  assert.equal(dec.version, 6);
  assert.equal(dec.itemId, 'ia:in.ernet.dli.2015.367520');
  assert.equal(dec.source, 'ia');
  assert.equal(dec.sourceId, 'in.ernet.dli.2015.367520');
  assert.equal(dec.page, 42);
  assert.equal(dec.zoom, 165);
  assert.equal(dec.fullscreen, true);
  assert.ok(Math.abs(dec.viewport.vx - 512) <= 2 && Math.abs(dec.viewport.vy - 340) <= 2, 'viewport within 0.2%');
  assert.equal(dec.ocrLineIdx, 3);
  assert.deepEqual(dec.ocrSel, { lineIdx: 3, start: 2, end: 9 });
  assert.equal(dec.annotations.length, 3);
  assert.equal(dec.annotations[1].target2, 'ocr');
  assert.equal(dec.annotations[1].c, 45);
  assert.equal(dec.annotations[1].ct, -20);
  assert.equal(dec.annotations[2].text, 'എൻ്റെ');
  assert.equal(dec.annotations[2].chars, true);
});

check('gpura numeric permalinks pick the shortest of legacy v1-v4 vs compact v6 and decode cleanly', () => {
  // Plain unrotated single-box Granthappura link stays compact and round-trips cleanly
  const gpTok = PermV5.encodeDocPermalinkAny(
    { itemId: '15039', page: 12, zoom: 125, annotations: [{ page: 12, type: 'b', x1: 10, y1: 20, x2: 200, y2: 150, color: 's' }] },
    { sources: Sources, parser: P }
  );
  const dec = PermV5.decodeDocPermalinkAny(gpTok, { sources: Sources, parser: P });
  assert.equal(dec.itemId, '15039');
  assert.equal(dec.source, 'gpura');
  assert.equal(dec.page, 12);
  assert.equal(dec.zoom, 125);
  assert.equal(dec.annotations.length, 1);

  // Rotated + Malayalam-annotated Granthappura link switches to v6 and packs rotation inside
  const gpRotTok = PermV5.encodeDocPermalinkAny(
    {
      itemId: '15039',
      page: 12,
      rotation: 90,
      annotations: [{ page: 12, type: 't', x1: 120, y1: 220, color: 'r', text: 'ഇതേതാ അക്ഷരം?' }],
    },
    { sources: Sources, parser: P }
  );
  assert.ok(PermV5.isV6Permalink(gpRotTok), 'rotated Malayalam-annotated gpura link must use compact v6');
  const decRot = PermV5.decodeDocPermalinkAny(gpRotTok, { sources: Sources, parser: P });
  assert.equal(decRot.itemId, '15039');
  assert.equal(decRot.rotation, 90);
  assert.equal(decRot.annotations[0].text, 'ഇതേതാ അക്ഷരം?');
});

check('v6 encodes double-headed arrows (a1) and ocrRange anchors losslessly without breaking legacy tokens', () => {
  const tok = PermV5.encodeDocPermalinkAny(
    {
      itemId: '38871',
      page: 130,
      ocrLineIdx: 23,
      annotations: [
        { page: 130, type: 'b', x1: 210, y1: 790, x2: 295, y2: 830, color: 'r' },
        { page: 130, type: 'b', target: 'ocr', ocrRange: { lineIdx: 23, start: 34, end: 37 }, color: 'r' },
        { page: 130, type: 'a', a1: true, target: 'scan', target2: 'ocr', x1: 298, y1: 796, ocrRange2: { lineIdx: 23, start: 34, end: 37 }, c: -55, ct: 12, color: 'r' },
        { page: 130, type: 'a', a1: true, x1: 100, y1: 200, x2: 300, y2: 200, color: 't' },
        { page: 130, type: 'a', target: 'ocr', target2: 'scan', ocrRange: { lineIdx: 5, start: 2, end: 6 }, x2: 400, y2: 500, c: 40, color: 's' },
        { page: 130, type: 't', chars: true, target: 'ocr', ocrRange: { lineIdx: 23, start: 34, end: 37 }, text: 'റ്റ്', color: 'r' },
      ],
    },
    { sources: Sources, parser: P }
  );
  assert.ok(PermV5.isV6Permalink(tok), 'a1/ocrRange gpura link must use compact v6');
  const dec = PermV5.decodeDocPermalinkAny(tok, { sources: Sources, parser: P });
  assert.equal(dec.itemId, '38871');
  assert.equal(dec.page, 130);
  assert.equal(dec.ocrLineIdx, 23);
  assert.equal(dec.annotations.length, 6);
  assert.equal(dec.annotations[5].type, 't');
  assert.equal(dec.annotations[5].chars, true);
  assert.equal(dec.annotations[5].target, 'ocr');
  assert.deepEqual(dec.annotations[5].ocrRange, { lineIdx: 23, start: 34, end: 37 });
  assert.equal(dec.annotations[5].text, 'റ്റ്');

  // Script summary and Telugu digit short name for U+ Chars headers
  assert.equal(P.summarizeUnicodeScripts(P.describeUnicodeChars('ന്തോ')), 'Malayalam');
  assert.equal(P.summarizeUnicodeScripts(P.describeUnicodeChars('ந்தோ')), 'Tamil');
  assert.equal(P.summarizeUnicodeScripts(P.describeUnicodeChars('मति')), 'Devanagari');
  assert.equal(P.summarizeUnicodeScripts(P.describeUnicodeChars('അനുमति')), 'Malayalam + Devanagari');
  const teThree = P.describeUnicodeChars('౩');
  assert.equal(teThree[0].name, 'DIGIT 3');
  assert.equal(P.summarizeUnicodeScripts(teThree), 'Telugu');
  assert.equal(P.summarizeUnicodeScripts(P.describeUnicodeChars('3')), 'ASCII');
  assert.deepEqual(dec.annotations[1].ocrRange, { lineIdx: 23, start: 34, end: 37 });
  assert.equal(dec.annotations[1].target, 'ocr');
  assert.equal(dec.annotations[2].type, 'a');
  assert.equal(dec.annotations[2].a1, true);
  assert.equal(dec.annotations[2].target, 'scan');
  assert.equal(dec.annotations[2].target2, 'ocr');
  assert.deepEqual(dec.annotations[2].ocrRange2, { lineIdx: 23, start: 34, end: 37 });
  assert.equal(dec.annotations[2].c, -55);
  assert.equal(dec.annotations[2].ct, 12);
  assert.equal(dec.annotations[3].a1, true);
  assert.equal(dec.annotations[3].c, undefined);
  assert.deepEqual(dec.annotations[4].ocrRange, { lineIdx: 5, start: 2, end: 6 });
  assert.equal(dec.annotations[4].a1, undefined);
  assert.equal(dec.annotations[4].c, 40);

  // Pre-existing v6 links decode unchanged
  const legacyNewton130 = PermV5.decodeDocPermalinkAny('~6AL60YwGu', { sources: Sources, parser: P });
  assert.equal(legacyNewton130.itemId, '38871');
  assert.equal(legacyNewton130.page, 130);
  assert.equal(legacyNewton130.ocrLineIdx, 23);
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

check('Scan display filters are always applied and start from the default look', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const defaultMarkup = ScanFilters.primitivesToMarkup(
    ScanFilters.buildScanFilterPrimitives(ScanFilters.defaultAdjust(), { magnification: 1, dpr: 1 })
  );
  for (const id of ['doc-scan-filter-base', 'doc-scan-filter-tiles']) {
    const m = html.match(new RegExp(`<filter id="${id}"[^>]*>(.*?)</filter>`, 's'));
    assert.ok(m, `index.html must define #${id}`);
    // The static markup is what shows before app.js runs: it must be the default look exactly.
    assert.equal(m[1], defaultMarkup, `#${id} must ship with the default filter chain`);
    assert.ok(css.includes(`filter: url(#${id})`), `style.css must apply #${id}`);
  }
  // The SVG default edgeMode ("duplicate") stalls zooming for minutes on machines without a GPU.
  assert.ok(!/<feConvolveMatrix[^>]*edgeMode="duplicate"/.test(html), 'convolution must use edgeMode="none"');
  assert.ok(!css.includes('.is-enhanced'), 'filters must not be gated behind a toggle class');
  assert.ok(!app.includes('doc-enhance-btn'), 'the Enhance toggle button must be gone');
  assert.ok(html.indexOf('src/viewer/scan_filters.js') < html.indexOf('src="app.js"'), 'scan_filters.js loads before app.js');
  assert.ok(html.indexOf('src/viewer/scan_geometry.js') < html.indexOf('src="app.js"'), 'scan_geometry.js loads before app.js');
});

// Deterministic pseudo-random generator so synthetic scans are identical on every run.
function makeRng(seed) {
  let x = seed >>> 0;
  return () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return x / 4294967296;
  };
}

// A synthetic "scan" strip: random ink blobs on paper with detail at every real pixel, optionally
// stored blown up k times (every real pixel repeated as a k x k block, plus compression-like noise).
function makeSyntheticStrip(width, height, k, seed) {
  const rnd = makeRng(seed);
  const rw = Math.ceil(width / k) + 2;
  const rh = Math.ceil(height / k) + 2;
  const real = new Float64Array(rw * rh);
  for (let i = 0; i < real.length; i++) real[i] = rnd() < 0.35 ? 40 + rnd() * 40 : 190 + rnd() * 50;
  const out = new Uint8ClampedArray(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      out[y * width + x] = real[Math.floor(y / k) * rw + Math.floor(x / k)] + (rnd() - 0.5) * 6;
    }
  }
  return out;
}

check('estimatePixelReplication finds blown-up masters and leaves real scans alone', () => {
  const W = 960;
  const H = 192;
  for (const k of [2, 3, 4, 6, 8]) {
    const est = Iiif.estimatePixelReplication(makeSyntheticStrip(W, H, k, 100 + k), W, H);
    assert.equal(est.factor, k, `a strip blown up ${k}x must be detected as ${k}, got ${est.factor}`);
    assert.equal(est.confident, true);
  }
  const real = Iiif.estimatePixelReplication(makeSyntheticStrip(W, H, 1, 7), W, H);
  assert.deepEqual([real.factor, real.confident], [1, true], 'a real scan has detail at every pixel');

  // JPEG-style 8 x 8 block seams on top of a real scan must not be mistaken for an 8x blow-up.
  const blocky = makeSyntheticStrip(W, H, 1, 11);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if ((Math.floor(x / 8) + Math.floor(y / 8)) % 2 === 0) blocky[y * W + x] += 7;
    }
  }
  assert.equal(Iiif.estimatePixelReplication(blocky, W, H).factor, 1);

  // Blank paper carries no evidence either way: the caller must try another strip.
  const blank = new Uint8ClampedArray(W * H).fill(244);
  const blankEst = Iiif.estimatePixelReplication(blank, W, H);
  assert.deepEqual([blankEst.factor, blankEst.confident], [1, false]);
  assert.deepEqual(Iiif.estimatePixelReplication(null, W, H), { factor: 1, energy: 0, confident: false });
});

check('replicationProbeRegions cuts thin 1:1 strips and skips small masters', () => {
  // IA in.gov.ignca.23290 page 60: a 763px scan stored as a 4576 x 6353 master.
  const regions = Iiif.replicationProbeRegions(4576, 6353);
  assert.equal(regions.length, 3);
  assert.deepEqual(regions[0], { x: 1512, y: 3072, w: 1536, h: 192 });
  regions.forEach((r) => {
    assert.ok(r.x % 24 === 0 && r.y % 24 === 0, 'offsets line up with every candidate block grid');
    assert.ok(r.x + r.w <= 4576 && r.y + r.h <= 6353);
  });
  // Landscape palm leaf (Granthappura sisupala-vadham-glp page 3)
  const leaf = Iiif.replicationProbeRegions(4923, 1376);
  assert.equal(leaf.length, 3);
  leaf.forEach((r) => assert.ok(r.y >= 0 && r.y + r.h <= 1376));
  assert.deepEqual(Iiif.replicationProbeRegions(1200, 900), [], 'small masters are not probed');
  assert.deepEqual(Iiif.replicationProbeRegions(0, 0), []);
});

check('buildPageImageUrl serves a blown-up master at its real pixel width', () => {
  const page = { base: 'https://iiif.archive.org/image/iiif/3/x%2Fp0059.jp2', width: 4576, height: 6353 };
  const real = { realWidth: 763 };
  assert.ok(Iiif.buildPageImageUrl(page, 1100, real).endsWith('/full/763,/0/default.jpg'));
  assert.ok(Iiif.buildPageImageUrl(page, 2400, real).endsWith('/full/763,/0/default.jpg'));
  assert.ok(Iiif.buildPageImageUrl(page, 'max', real).endsWith('/full/763,/0/default.jpg'));
  assert.ok(Iiif.buildPageImageUrl(page, 180, real).endsWith('/full/180,/0/default.jpg'), 'thumbnails stay small');
  // Real scans (no realWidth) keep the existing behaviour.
  assert.ok(Iiif.buildPageImageUrl(page, 1100).endsWith('/full/1100,/0/default.jpg'));
  assert.ok(Iiif.buildPageImageUrl(page, 'max', { realWidth: 0 }).endsWith('/full/max/0/default.jpg'));
  assert.ok(Iiif.buildPageImageUrl(page, 'max', { realWidth: 4576 }).endsWith('/full/max/0/default.jpg'));
});

check('computeIiifTilePlan never cuts tiles finer than a blown-up master really is', () => {
  const base = 'https://example.org/iiif/p1';
  const view = { viewLeft: 0, viewTop: 0, viewRight: 2000, viewBottom: 900 };
  // 6x blow-up whose base image (763px) already holds every real pixel: no tiles at any zoom.
  const none = Iiif.computeIiifTilePlan({
    base, nativeW: 4576, nativeH: 6353, baseImgW: 763, surfaceW: 2059, surfaceH: 2859, dpr: 2, minScale: 6, ...view,
  });
  assert.equal(none.active, false);
  // 2x blow-up of a 3000px scan shown on a 2000px wide HiDPI surface: tiles at scale 2, never 1.
  const two = Iiif.computeIiifTilePlan({
    base, nativeW: 6000, nativeH: 8000, baseImgW: 1100, surfaceW: 2000, surfaceH: 2667, dpr: 2, minScale: 2, ...view,
  });
  assert.equal(two.active, true);
  assert.equal(two.scale, 2);
  assert.ok(two.tiles[0].url.endsWith('/0,0,2048,2048/1024,/0/default.jpg'), two.tiles[0].url);
  // Same page as a real scan (minScale 1) does go to scale 1.
  const one = Iiif.computeIiifTilePlan({
    base, nativeW: 6000, nativeH: 8000, baseImgW: 1100, surfaceW: 2000, surfaceH: 2667, dpr: 2, ...view,
  });
  assert.equal(one.scale, 1);
});

check('Adjust scan defaults reproduce the approved look and adapt sharpening to magnification', () => {
  const def = ScanFilters.defaultAdjust();
  assert.deepEqual(def, { exposure: 0, highlights: 0, shadows: 0, contrast: 22, clarity: 0, sharpen: 45, cleanPaper: 0, dehaze: 0, vibrance: 0 });
  assert.equal(ScanFilters.isDefaultAdjust(def), true);
  assert.equal(ScanFilters.isNeutralAdjust(def), false);
  assert.deepEqual(ScanFilters.ADJUST_CONTROLS.map((c) => c.key), [
    'exposure', 'highlights', 'shadows', 'contrast', 'clarity', 'sharpen', 'cleanPaper', 'dehaze', 'vibrance',
  ]);
  assert.equal(ScanFilters.CONTROL_BY_KEY.whites, undefined, 'Whites slider removed (redundant with exposure)');
  assert.equal(ScanFilters.CONTROL_BY_KEY.vibrance.label, 'Saturation');
  assert.deepEqual(ScanFilters.normalizeAdjust({ whites: 40, contrast: 22, sharpen: 45 }), def, 'legacy whites key is ignored');
  assert.ok(ScanFilters.ADJUST_CONTROLS.every((c) => typeof c.group === 'string' && c.group.length > 0));

  // Shown at its own resolution: the same two primitives the viewer shipped with.
  const atNative = ScanFilters.buildScanFilterPrimitives(def, { magnification: 1, dpr: 2 });
  assert.deepEqual(atNative.map((p) => p.tag), ['feConvolveMatrix', 'feColorMatrix']);
  assert.equal(atNative[0].attrs.kernelMatrix, '0 -0.45 0 -0.45 2.8 -0.45 0 -0.45 0');
  assert.equal(atNative[0].attrs.edgeMode, 'none', 'edgeMode "duplicate" stalls zooming without a GPU');
  assert.equal(atNative[1].attrs.values, '1.22 0 0 0 -0.11 0 1.22 0 0 -0.11 0 0 1.22 0 -0.11 0 0 0 1 0');
  const affine = ScanFilters.toneAffine(def);
  assert.ok(Math.abs(affine.slope - 1.22) < 1e-9 && Math.abs(affine.intercept + 0.11) < 1e-9);

  // Magnified 4x (one real pixel = 4 device pixels): unsharp mask with a 2 device px radius,
  // i.e. 1 CSS px at device pixel ratio 2, instead of a 3x3 kernel tracing the enlargement grid.
  const magnified = ScanFilters.buildScanFilterPrimitives(def, { magnification: 4, dpr: 2 });
  assert.deepEqual(magnified.map((p) => p.tag), ['feGaussianBlur', 'feComposite', 'feColorMatrix']);
  assert.equal(magnified[0].attrs.stdDeviation, '1');
  assert.equal(magnified[1].attrs.operator, 'arithmetic');
  assert.ok(Math.abs(Number(magnified[1].attrs.k2) + Number(magnified[1].attrs.k3) - 1) < 1e-6, 'unsharp mask keeps flat areas unchanged');
  assert.equal(ScanFilters.sharpenPlan(def, 1.3).kind, 'conv');
  assert.equal(ScanFilters.sharpenPlan(def, 1.4).kind, 'usm');
  assert.equal(ScanFilters.sharpenPlan({ ...def, sharpen: 0 }, 4).kind, 'none');

  // Every slider at zero: no filter at all, the scan is shown exactly as served.
  const zero = ScanFilters.normalizeAdjust({ exposure: 0, highlights: 0, shadows: 0, contrast: 0, clarity: 0, sharpen: 0, cleanPaper: 0, dehaze: 0, vibrance: 0 });
  assert.equal(ScanFilters.isNeutralAdjust(zero), true);
  assert.deepEqual(ScanFilters.buildScanFilterPrimitives(zero, { magnification: 1, dpr: 1 }), []);
  assert.equal(ScanFilters.primitivesToMarkup([]), '');

  // Vibrance -100 desaturates fully to grayscale (even alongside dehaze); +100 boosts gently to 1.8.
  const gray = ScanFilters.buildScanFilterPrimitives({ ...zero, vibrance: -100 }, { magnification: 1, dpr: 1 });
  assert.deepEqual(gray.map((p) => [p.tag, p.attrs.type, p.attrs.values]), [['feColorMatrix', 'saturate', '0']]);
  const vivid = ScanFilters.buildScanFilterPrimitives({ ...zero, vibrance: 100 }, { magnification: 1, dpr: 1 });
  assert.deepEqual(vivid.map((p) => [p.tag, p.attrs.type, p.attrs.values]), [['feColorMatrix', 'saturate', '1.8']]);
  const grayDehaze = ScanFilters.buildScanFilterPrimitives({ ...zero, dehaze: 100, vibrance: -100 }, { magnification: 1, dpr: 1 });
  assert.equal(grayDehaze[0].attrs.values, '0');

  // Clean paper appends a luminance-masked dilate+blur blend whose mask stays 0 on dark ink and rises to 1 at strength 100.
  const cleanedLow = ScanFilters.buildScanFilterPrimitives({ ...zero, cleanPaper: 20 }, { magnification: 1, dpr: 1 });
  assert.deepEqual(cleanedLow.map((p) => p.tag), [
    'feMorphology', 'feGaussianBlur', 'feColorMatrix', 'feComponentTransfer', 'feComposite', 'feComposite',
  ]);
  assert.equal(cleanedLow[0].attrs.radius, '1');
  const cleanedFull = ScanFilters.buildScanFilterPrimitives({ ...zero, cleanPaper: 100 }, { magnification: 1, dpr: 1 });
  assert.equal(cleanedFull[0].attrs.radius, '2');
  const maskTable = cleanedFull[3].children[0].attrs.tableValues.split(' ').map(Number);
  assert.equal(maskTable.length, 33);
  assert.equal(maskTable[0], 0);
  assert.equal(maskTable[12], 0);
  assert.equal(maskTable[maskTable.length - 1], 1);
  for (let i = 1; i < maskTable.length; i++) {
    assert.ok(maskTable[i] >= maskTable[i - 1], 'paper cleanup mask stays monotone');
  }
});

check('Adjust scan sliders are clamped and every tone curve stays monotone', () => {
  const wild = ScanFilters.normalizeAdjust({ clarity: 999, dehaze: -999, vibrance: -250, cleanPaper: 180, exposure: 'x', contrast: 12.6, sharpen: -5, whites: 80, bogus: 3 });
  assert.deepEqual(wild, { exposure: 0, highlights: 0, shadows: 0, contrast: 13, clarity: 100, sharpen: 0, cleanPaper: 100, dehaze: -100, vibrance: -100 });

  // Highlights / shadows / dehaze need a real curve: a 33-entry table from black to white.
  const curved = ScanFilters.buildScanFilterPrimitives({ ...ScanFilters.defaultAdjust(), shadows: 60, highlights: -60 }, { magnification: 1, dpr: 1 });
  const transfer = curved[curved.length - 1];
  assert.equal(transfer.tag, 'feComponentTransfer');
  assert.deepEqual(transfer.children.map((c) => c.tag), ['feFuncR', 'feFuncG', 'feFuncB']);
  const table = transfer.children[0].attrs.tableValues.split(' ').map(Number);
  assert.equal(table.length, 33);
  const markup = ScanFilters.primitivesToMarkup(curved);
  assert.ok(markup.includes('<feFuncR type="table"') && markup.includes('</feComponentTransfer>'));

  // A tone curve must never make a lighter tone come out darker than a darker one.
  const extremes = [-100, 0, 100];
  for (const highlights of extremes) {
    for (const shadows of extremes) {
      for (const dehaze of extremes) {
        for (const contrast of extremes) {
          for (const exposure of [-100, 100]) {
            const tone = ScanFilters.buildToneFunction({ clarity: 0, dehaze, exposure, contrast, highlights, shadows, sharpen: 0 });
            let prev = -1;
            for (let i = 0; i <= 64; i++) {
              const v = tone(i / 64);
              assert.ok(v >= 0 && v <= 1, 'tone stays within black..white');
              assert.ok(v >= prev - 1e-9, `curve reversed at ${i}/64 for h=${highlights} s=${shadows} d=${dehaze} c=${contrast} e=${exposure}`);
              prev = v;
            }
          }
        }
      }
    }
  }
  // Shadows +100 lifts a dark tone; highlights -100 tames a light one; mid grey stays put.
  const lift = ScanFilters.buildToneFunction({ ...ScanFilters.defaultAdjust(), contrast: 0, shadows: 100, highlights: -100 });
  assert.ok(lift(0.25) > 0.4 && lift(0.75) < 0.6 && Math.abs(lift(0.5) - 0.5) < 1e-9);
});

check('Page rotation maps page points to where they are shown, and back', () => {
  assert.deepEqual([0, 90, 180, 270, 360, -90, 450, 44, 46].map(ScanGeo.normalizeRotation), [0, 90, 180, 270, 0, 270, 90, 0, 90]);
  assert.equal(ScanGeo.rotateBy(270, 90), 0);
  assert.equal(ScanGeo.rotateBy(0, -90), 270);
  assert.deepEqual([0, 90, 180, 270].map(ScanGeo.isQuarterTurn), [false, true, false, true]);

  // Where the page's four corners end up on screen (a = across, b = down the turned page's box).
  const corners = { topLeft: [0, 0], topRight: [1, 0], bottomRight: [1, 1], bottomLeft: [0, 1] };
  const shown = (rot, name) => ScanGeo.unitToView(rot, corners[name][0], corners[name][1]);
  assert.deepEqual(shown(0, 'topLeft'), [0, 0]);
  // Quarter turn right: the page's top edge becomes the right edge of the view.
  assert.deepEqual(shown(90, 'topLeft'), [1, 0]);
  assert.deepEqual(shown(90, 'topRight'), [1, 1]);
  assert.deepEqual(shown(90, 'bottomLeft'), [0, 0]);
  // Half turn: everything is mirrored through the centre.
  assert.deepEqual(shown(180, 'topLeft'), [1, 1]);
  // Quarter turn left: the page's top edge becomes the left edge of the view.
  assert.deepEqual(shown(270, 'topLeft'), [0, 1]);
  assert.deepEqual(shown(270, 'topRight'), [0, 0]);

  // Converting to the screen and back returns the same page point at every rotation.
  for (const rot of [0, 90, 180, 270]) {
    for (const [u, v] of [[0.1, 0.2], [0.75, 0.4], [0.5, 0.5], [0, 1]]) {
      const [a, b] = ScanGeo.unitToView(rot, u, v);
      const back = ScanGeo.viewToUnit(rot, a, b);
      assert.ok(Math.abs(back[0] - u) < 1e-12 && Math.abs(back[1] - v) < 1e-12, `round trip at ${rot}`);
    }
  }

  // An OCR line box near the top-left of the page, wide and short ...
  const box = ScanGeo.unitRectToView(90, 0.1, 0.05, 0.6, 0.02);
  // ... sits near the top-right when turned right, and is now narrow and tall.
  assert.ok(Math.abs(box.a0 - 0.93) < 1e-9 && Math.abs(box.a1 - 0.95) < 1e-9);
  assert.ok(Math.abs(box.b0 - 0.1) < 1e-9 && Math.abs(box.b1 - 0.7) < 1e-9);
  // The visible slice of a turned page converts back to the page region that tiles must cover.
  const vis = ScanGeo.viewRectToUnit(90, 0.93, 0.1, 0.95, 0.7);
  assert.ok(Math.abs(vis.u0 - 0.1) < 1e-9 && Math.abs(vis.u1 - 0.7) < 1e-9);
  assert.ok(Math.abs(vis.v0 - 0.05) < 1e-9 && Math.abs(vis.v1 - 0.07) < 1e-9);

  // A portrait page (1414 high per 1000 wide) turned sideways is 707 high per 1000 wide.
  assert.equal(ScanGeo.viewAspectH(0, 1414), 1414);
  assert.ok(Math.abs(ScanGeo.viewAspectH(90, 1414) - 707.2135) < 0.001);
  assert.ok(Math.abs(ScanGeo.viewAspectH(270, 1414) - 707.2135) < 0.001);
});

check('Viewer keeps the turn on a child of the page surface and carries it in the URL', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  // The surface must stay untransformed so its on-screen box describes the turned page.
  const surfaceRule = css.match(/(?:^|\n)\.doc-page-surface\s*\{([^}]*)\}/);
  assert.ok(surfaceRule && !/transform\s*:/.test(surfaceRule[1]), '.doc-page-surface must not be transformed');
  for (const [rot, fn] of [['90', 'rotate(90deg) translateY(-100%)'], ['180', 'rotate(180deg) translate(-100%, -100%)'], ['270', 'rotate(270deg) translateX(-100%)']]) {
    const rules = [...css.matchAll(new RegExp(`\\.doc-page-surface\\[data-rot="${rot}"\\] > \\.doc-page-rot\\s*\\{([^}]*)\\}`, 'g'))];
    assert.ok(rules.some((r) => r[1].includes(fn)), `data-rot=${rot} must turn .doc-page-rot with ${fn}`);
  }
  // Every page layer lives inside the rotator, in DOM order: image, tiles, PDF canvas, OCR boxes, marks.
  const iRot = app.indexOf('id="doc-page-rot"');
  const order = ['id="iiif-zoom-img"', 'id="doc-iiif-tile-layer"', 'id="doc-pdf-canvas"', 'class="doc-ocr-layer"', 'id="doc-annot-svg"'].map((t) => app.indexOf(t));
  assert.ok(iRot > 0 && order[0] > iRot, 'page layers must follow the rotator opening tag');
  assert.deepEqual(order.slice().sort((a, b) => a - b), order, 'page layers must keep their paint order');
  assert.ok(app.includes('`p=${token}&rot=${rot}`'), 'legacy links keep rotation beside the packed token');
  assert.ok(app.includes('extractBareCompactToken'), 'app decodes bare ?~ v6 tokens');
});

check('v6 permalink codec shrinks rotated annotated external URLs and stays 100% backward compatible with v5', () => {
  const extPath = path.join(__dirname, '..', 'data', 'external_catalog.json');
  const ext = JSON.parse(fs.readFileSync(extPath, 'utf8'));
  PermV5.registerCatalogShortIds(ext.items);

  // Real-world published v5 token with 3 annotations (box + Malayalam note + curved arrow)
  const legacyV5 = '~ASaW4uZ292LmlnbmNhLjIzMjkwyg1HNDNOICVvRmjweEgNxRkPSY9JfEELK5tvYQR_BIzdCm4nJA';
  const decLegacy = PermV5.decodeDocPermalinkAny(legacyV5, { sources: Sources, parser: P });
  assert.equal(decLegacy.version, 5);
  assert.equal(decLegacy.itemId, 'ia:in.gov.ignca.23290');
  assert.equal(decLegacy.page, 60);
  assert.equal(decLegacy.annotations.length, 3);
  assert.equal(decLegacy.annotations[1].text, 'ഇതേതാ അക്ഷരം?');

  // Re-encode with rotation=90 using v6 Catalog Short ID + bare ?~
  const v6Tok = PermV5.encodeDocPermalinkAny({ ...decLegacy, rotation: 90 }, { sources: Sources, parser: P });
  assert.ok(PermV5.isV6Permalink(v6Tok), 'must emit v6 token');
  // Legacy query was `?p=` + 77 + `&rot=90` = 87 chars; v6 query `?` + tok must be <= 46 chars (>47% savings)
  assert.ok(v6Tok.length + 1 <= 46, `expected <=46 query chars, got ${v6Tok.length + 1}`);
  const decV6 = PermV5.decodeDocPermalinkAny(v6Tok, { sources: Sources, parser: P });
  assert.equal(decV6.version, 6);
  assert.equal(decV6.itemId, 'ia:in.gov.ignca.23290');
  assert.equal(decV6.page, 60);
  assert.equal(decV6.rotation, 90);
  assert.ok(Math.abs(decV6.zoom - 335) <= 10);
  assert.ok(Math.abs(decV6.viewport.vx - 268) <= 2 && Math.abs(decV6.viewport.vy - 846) <= 2);
  assert.deepEqual(decV6.annotations, decLegacy.annotations);

  // Stateless fallback also compresses >45% without relying on catalog IDs
  const statTok = PermV5.encodeV6Permalink({ ...decLegacy, rotation: 90, stateless: true }, { sources: Sources });
  assert.ok(statTok.length + 1 <= 48, `expected <=48 stateless query chars, got ${statTok.length + 1}`);
  const decStat = PermV5.decodeDocPermalinkAny(statTok, { sources: Sources, parser: P });
  assert.equal(decStat.itemId, 'ia:in.gov.ignca.23290');
  assert.equal(decStat.rotation, 90);
  assert.deepEqual(decStat.annotations, decLegacy.annotations);
});

check('external_short_ids.json and external_catalog.json cid registry are consistent and round-trip all items', () => {
  const ext = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'external_catalog.json'), 'utf8'));
  const reg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'external_short_ids.json'), 'utf8'));
  assert.ok(Array.isArray(reg.keys) && reg.keys.length >= ext.items.length, 'registry must cover all items');
  PermV5.registerCatalogShortIds(ext.items);

  const seenCids = new Set();
  for (const it of ext.items) {
    assert.ok(Number.isInteger(it.cid) && it.cid >= 1, `missing valid cid on ${it.source}:${it.sourceId}`);
    assert.ok(!seenCids.has(it.cid), `duplicate cid ${it.cid}`);
    seenCids.add(it.cid);
    assert.equal(reg.keys[it.cid - 1], `${it.source}:${it.sourceId}`, `registry mismatch for cid ${it.cid}`);
  }

  // Round-trip every catalog item in both catalog-ID and stateless modes (rotation + page)
  for (let i = 0; i < ext.items.length; i++) {
    const it = ext.items[i];
    const key = `${it.source}:${it.sourceId}`;
    const rot = (i % 4) * 90;
    const tokC = PermV5.encodeV6Permalink({ itemId: key, page: (i % 40) + 1, rotation: rot }, { sources: Sources });
    const decC = PermV5.decodeDocPermalinkAny(tokC, { sources: Sources, parser: P });
    assert.equal(decC.itemId, key);
    assert.equal(decC.page, (i % 40) + 1);
    assert.equal(decC.rotation, rot);

    const tokS = PermV5.encodeV6Permalink({ itemId: key, page: 3, rotation: rot, stateless: true }, { sources: Sources });
    const decS = PermV5.decodeDocPermalinkAny(tokS, { sources: Sources, parser: P });
    assert.equal(decS.itemId, key);
    assert.equal(decS.page, 3);
    assert.equal(decS.rotation, rot);
  }
});

check('v6 Malayalam, English, mixed, and non-Latin text codecs round-trip losslessly and reject corrupt tokens', () => {
  const texts = [
    'ഇതേതാ അക്ഷരം?',
    'വട്ടെഴുത്ത് ലിപി · ൻെറ ൻ്റ ർ ൽ ൾ ൺ ൿ',
    'Compare with Plate 60, line 4 (Huzur Plates)\nNote: check "scale .5" & \'date\'!',
    'Mixed മലയാളം + English 2026 @#$%^&*~`[]{}|<>',
    'தமிழ் எழுத்துக்கள் · देवनागरी · 🔍📜',
    'A',
    '!',
  ];
  for (const text of texts) {
    const tok = PermV5.encodeV6Permalink(
      {
        itemId: 'ia:in.gov.ignca.23290',
        page: 2,
        annotations: [
          { page: 2, type: 't', x1: 120, y1: 340, color: 't', text, chars: text.length < 8 },
          { page: 2, type: 'u', x1: 120, y1: 350, x2: 180, y2: 350, color: 't', c: -18, ct: 12 },
        ],
      },
      { sources: Sources }
    );
    const dec = PermV5.decodeDocPermalinkAny(tok, { sources: Sources, parser: P });
    assert.equal(dec.annotations[0].text, text, `text round-trip failed for ${text}`);
    assert.equal(dec.annotations[1].c, -18);
    assert.equal(dec.annotations[1].ct, 12);
  }
  // Corrupt / truncated tokens must return null cleanly
  assert.equal(PermV5.decodeDocPermalinkAny('~', { sources: Sources, parser: P }), null);
  assert.equal(PermV5.decodeDocPermalinkAny('~w2h8', { sources: Sources, parser: P }), null);
  assert.equal(PermV5.decodeDocPermalinkAny('~zzzzzzzz', { sources: Sources, parser: P }), null);
});

check('ScanFilters adjustment history, Copy previous picker, and diff summary handle per-page and cross-book reuse', () => {
  const def = ScanFilters.defaultAdjust();
  const plate60 = { ...def, clarity: 40, shadows: 60 };
  const plate60Tweaked = { ...def, clarity: 45, shadows: 60 };
  const palmLeaf = { ...def, dehaze: 30, exposure: -15 };

  assert.equal(ScanFilters.equalAdjust(def, ScanFilters.defaultAdjust()), true);
  assert.equal(ScanFilters.equalAdjust(def, plate60), false);
  assert.equal(ScanFilters.summarizeAdjustDiff(def), '');
  assert.equal(ScanFilters.summarizeAdjustDiff(plate60), 'Shadows +60, Clarity +40');
  assert.equal(ScanFilters.summarizeAdjustDiff(palmLeaf), 'Exposure \u221215, Dehaze +30');

  // Default values are never pushed into copyable history
  let h = ScanFilters.recordAdjustHistory([], def, { itemId: 'ia:1', page: 60 });
  assert.equal(h.length, 0);
  assert.equal(ScanFilters.pickCopyableAdjust(h, def), null);

  // Adjusting p.60 records slot 0; dragging again on p.60 updates slot 0 in place
  h = ScanFilters.recordAdjustHistory(h, plate60, { itemId: 'ia:1', page: 60 });
  h = ScanFilters.recordAdjustHistory(h, plate60Tweaked, { itemId: 'ia:1', page: 60 });
  assert.equal(h.length, 1);
  assert.equal(h[0].adj.clarity, 45);
  assert.equal(h[0].page, 60);

  // On p.60 itself, nothing differs so Copy previous is null; on fresh p.63, it picks p.60
  assert.equal(ScanFilters.pickCopyableAdjust(h, plate60Tweaked), null);
  const forP63 = ScanFilters.pickCopyableAdjust(h, def);
  assert.ok(forP63 && forP63.page === 60 && forP63.adj.clarity === 45);

  // Adjusting another book shifts p.60 into slot 1; while on the other book, Copy previous offers p.60
  h = ScanFilters.recordAdjustHistory(h, palmLeaf, { itemId: 'eap:2', page: 6 });
  assert.equal(h.length, 2);
  assert.equal(h[0].itemId, 'eap:2');
  assert.equal(h[1].itemId, 'ia:1');
  const priorOnEap = ScanFilters.pickCopyableAdjust(h, palmLeaf);
  assert.ok(priorOnEap && priorOnEap.itemId === 'ia:1' && priorOnEap.adj.clarity === 45);
});

check('ContentSearch matches printed page spans and cross-edition concordance ranges without noisy bare-number hits', () => {
  assert.deepEqual(ContentSearch.parsePageQueryToken('278'), { start: 278, end: 278, explicit: false });
  assert.deepEqual(ContentSearch.parsePageQueryToken('p.278'), { start: 278, end: 278, explicit: true });
  assert.deepEqual(ContentSearch.parsePageQueryToken('pp. 278–282'), { start: 278, end: 282, explicit: true });
  assert.equal(ContentSearch.parsePageQueryToken('1988'), null, 'bare publication year must not parse as a page');
  assert.equal(ContentSearch.parsePageQueryToken('282-278'), null, 'inverted range must be rejected');

  const map = ContentSearch.hydrateTocIndex({
    books: {
      'ia:orig': [
        { t: 'XII. Two Inscriptions of Vikramaditya-Varaguna (Paliyam Plates of the Vrishni-Kula)', p: '187', pe: 195, l: 236, ap: [[275, 290]] },
        { t: 'XV. Some Later Pandya Inscriptions (Continued)', p: '251', pe: 282, l: 304, ap: [[361, 394]] },
      ],
      'ia:reprint': [
        { t: 'XII. Two Inscriptions of Vikramaditya-Varaguna (Paliyam Plates of the Vrishni-Kula)', p: '275', pe: 290, l: 272, ap: [[187, 195]] },
        { t: 'XIII. The Tirupparappu Fragmentary Copper-Plate Inscription', p: '291', l: 288 },
      ],
    },
  }, P);

  const orig = map.get('ia:orig');
  const rep = map.get('ia:reprint');
  assert.equal(ContentSearch.formatTocAltPages(rep[0]), 'alt. ed. pp. 187 to 195');
  assert.equal(ContentSearch.formatTocAltPages(rep[1]), '');

  // Reprint matches 278, p. 278, and pp. 278-282 directly on Part XII
  const rBare = ContentSearch.evaluateTocForKeywords(rep, ['TAS', 'vol', '1', '278'], ['tas', 'vol', '1', '278'], [true, true, true, false], P);
  assert.equal(rBare.matched, true);
  assert.equal(rBare.hits.length, 1);
  assert.equal(rBare.hits[0].leaf, 272);

  const rRange = ContentSearch.evaluateTocForKeywords(rep, ['TAS', 'vol', '1', 'pp', '278-282'], ['tas', 'vol', '1', 'pp', '278-282'], [true, true, true, false, false], P);
  assert.equal(rRange.matched, true);
  assert.equal(rRange.hits[0].leaf, 272);

  const rPrefixed = ContentSearch.evaluateTocForKeywords(rep, ['TAS', 'vol', '1', 'p', '189'], ['tas', 'vol', '1', 'p', '189'], [true, true, true, false, false], P);
  assert.equal(rPrefixed.matched, true);
  assert.equal(rPrefixed.hits[0].leaf, 272);

  // Original edition ranks its primary span (No. XV, pp. 251 to 282) ahead of alternate-edition No. XII (1988 pp. 275 to 290)
  const oBoth = ContentSearch.evaluateTocForKeywords(orig, ['TAS', 'vol', '1', '278'], ['tas', 'vol', '1', '278'], [true, true, true, false], P);
  assert.equal(oBoth.matched, true);
  assert.deepEqual(oBoth.hits.map((h) => h.leaf), [304, 236]);

  // Bare unanchored number without any metadata match must NOT trigger a page-range hit
  const unanchored = ContentSearch.evaluateTocForKeywords(rep, ['278'], ['278'], [false], P);
  assert.equal(unanchored.matched, false);

  // In-book Contents drawer explicitly opts in with allowPageRange: true
  assert.equal(ContentSearch.tocEntryMatchesKeyword(rep[0], '278', '278', P, { allowPageRange: true }), true);
  assert.equal(ContentSearch.tocEntryMatchesKeyword(rep[0], '278', '278', P), false);
});

check('ScriptTranslit converts Indic scripts deterministically to everyday Malayalam and ISO 15919', () => {
  assert.equal(ScriptTranslit.hasTransliterableScript('Plain English text 123', 'iso'), false);
  assert.equal(ScriptTranslit.hasTransliterableScript('സർ ഐസക് ന്യൂട്ടൻ', 'iso'), true);
  assert.equal(ScriptTranslit.hasTransliterableScript('സർ ഐസക് ന്യൂട്ടൻ', 'ml'), false);
  assert.equal(ScriptTranslit.hasTransliterableScript('மேல்காணியார்', 'ml'), true);

  // Tamil -> everyday Malayalam (ந & ன -> ന, atomic chillus, geminate/homorganic conjuncts kept, ZWNJ after pulli handled)
  assert.equal(
    ScriptTranslit.transliterateText('மேல்காணியார்\u200c குளத்துக்கும்\u200c மேலெல்லை', 'ml'),
    'മേൽകാണിയാർ കുളത്തുക്കും മേലെല്ലൈ'
  );
  assert.equal(
    ScriptTranslit.transliterateText('வண்டாழங்கோட்டுக்கு சென்றுவருவன தென்பா', 'ml'),
    'വണ്ടാഴങ്കോട്ടുക്കു ചെന്റുവരുവന തെൻപാ'
  );
  // Trailing hyphen preserves explicit virama on wrapped words
  assert.equal(ScriptTranslit.transliterateText('குளத்துக்கும்-', 'ml'), 'കുളത്തുക്കുമ്-');
  // ISO 15919 romanization
  assert.equal(
    ScriptTranslit.transliterateText('இளைஞ்த்துக்கு மேலெல்லை மேல்காணியார்', 'iso'),
    'iḷaiñttukku mēlellai mēlkāṇiyār'
  );
  assert.equal(ScriptTranslit.transliterateText('स्वस्ति श्री वृष्णिकुल धर्मम्', 'ml'), 'സ്വസ്തി ശ്രീ വൃഷ്ണികുല ധർമം');
  assert.equal(ScriptTranslit.transliterateText('स्वस्ति श्री वृष्णिकुल धर्मम्', 'iso'), 'svasti śrī vr̥ṣṇikula dharmam');
  // Malayalam text stays untouched when target is 'ml' and romanizes cleanly to ISO 15919
  assert.equal(ScriptTranslit.transliterateText('സർ ഐസക് ന്യൂട്ടൻ', 'ml'), 'സർ ഐസക് ന്യൂട്ടൻ');
  assert.equal(ScriptTranslit.transliterateText('സർ ഐസക് ന്യൂട്ടൻ', 'iso'), 'sar aisak nyūṭṭan');
});

check('FontPicker catalog, script tab routing, URL helpers, and persistence', async () => {
  const mlFonts = FontPicker.CATALOGS.ml;
  const sulekha = mlFonts.find((f) => f.id === 'other-sulekha');
  assert.ok(sulekha, 'Sulekha must be in Malayalam catalog');
  assert.equal(sulekha.faces[0].url, 'https://cibu.github.io/sulekha/fonts/Sulekha.woff2');
  assert.ok(
    sulekha.fallbackUrls.includes('https://cdn.jsdelivr.net/gh/cibu/sulekha@main/fonts/Sulekha.woff2')
  );
  const sulekha2022 = mlFonts.find((f) => f.id === 'other-sulekha-2022');
  const sulekha1971 = mlFonts.find((f) => f.id === 'other-sulekha-1971');
  const strictManjari = mlFonts.find((f) => f.id === 'other-strict-manjari');
  assert.ok(strictManjari && strictManjari.name === 'Manjari Strict' && strictManjari.cssFamily === 'Manjari Strict');
  assert.equal(strictManjari.faces.length, 3);
  assert.equal(
    strictManjari.faces[0].url,
    'https://cibu.github.io/archive-annotator/fonts/StrictManjari-Regular.woff2'
  );
  strictManjari.faces.forEach((face) => {
    const file = face.url.split('/').pop();
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'fonts', file)), `missing staged font asset fonts/${file}`);
  });
  assert.ok(sulekha2022 && sulekha1971, 'Sulekha 2022 and 1971 must be in Malayalam catalog');
  assert.equal(sulekha2022.faces[0].url, 'https://cibu.github.io/sulekha/fonts/Sulekha2022.woff2');
  assert.equal(sulekha1971.faces[0].url, 'https://cibu.github.io/sulekha/fonts/Sulekha1971.woff2');
  for (const f of mlFonts) {
    for (const face of f.faces || []) {
      assert.ok(!face.url.startsWith('./fonts/'), `No local relative font URL: ${face.url}`);
    }
  }

  assert.deepEqual(FontPicker.detectScriptTabs('സർ ഐസക് ന്യൂട്ടൻ'), ['ml', 'latin']);
  assert.deepEqual(FontPicker.detectScriptTabs('மேல்காணியார் குளத்துக்கும்'), ['ta', 'latin']);
  assert.deepEqual(
    FontPicker.detectScriptTabs('மேல்காணியார்', { translitMode: 'ml' }),
    ['ml', 'ta', 'latin']
  );
  assert.deepEqual(
    FontPicker.detectScriptTabs('மேல்காணியார்', { translitMode: 'iso' }),
    ['latin', 'ta']
  );
  assert.deepEqual(FontPicker.detectScriptTabs('स्वस्ति श्री'), ['deva', 'latin']);
  assert.deepEqual(FontPicker.detectScriptTabs('தமிழ் தமிழ் മലയാളം'), ['ta', 'ml', 'latin']);
  assert.deepEqual(FontPicker.detectScriptTabs('Plain English'), ['latin', 'ml']);
  assert.deepEqual(FontPicker.detectScriptTabs('Plain English', { itemLang: 'ta' }), ['ta', 'latin']);
  assert.deepEqual(FontPicker.detectScriptTabs('', { allScripts: true }), ['ml', 'ta', 'kn', 'deva', 'te', 'latin']);
  assert.deepEqual(
    FontPicker.detectScriptTabs('', { allScripts: true, itemLang: 'ta' }),
    ['ta', 'ml', 'kn', 'deva', 'te', 'latin']
  );
  assert.equal(FontPicker.SCRIPTS.latin.label, 'Latin');

  assert.deepEqual(
    FontPicker.rewriteGitHubFontUrls('https://github.com/cibu/sulekha/blob/main/fonts/Sulekha.woff2?raw=true'),
    [
      'https://cdn.jsdelivr.net/gh/cibu/sulekha@main/fonts/Sulekha.woff2',
      'https://raw.githubusercontent.com/cibu/sulekha/main/fonts/Sulekha.woff2',
    ]
  );
  assert.deepEqual(FontPicker.rewriteGitHubFontUrls('javascript:alert(1)'), []);
  assert.deepEqual(FontPicker.rewriteGitHubFontUrls('data:font/woff2;base64,AAA'), []);

  assert.equal(FontPicker.inferFontNameFromUrl('https://example.com/My_Font-Regular.woff2'), 'My Font');
  assert.equal(FontPicker.inferFontFormatTag('https://example.com/Font.otf?v=2'), 'OTF');
  assert.equal(FontPicker.detectFontInputKind(''), 'empty');
  assert.equal(FontPicker.detectFontInputKind('Manjari'), 'web');
  assert.equal(FontPicker.detectFontInputKind('https://example.com/a.ttf'), 'url');
  assert.equal(FontPicker.buildScriptFontValue('ml', FontPicker.CATALOGS.ml[0]), FontPicker.SCRIPTS.ml.fallback);
  assert.ok(FontPicker.buildScriptFontValue('ml', sulekha).startsWith("'Sulekha', "));
  assert.equal(FontPicker.buildScriptFontValue('latin', { id: 'latin:lora', cssFamily: 'Lora' }), "'Lora'");

  const store = new Map();
  const prevStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  try {
    const mgr = new FontPicker.FontManager();
    assert.equal(mgr.isDefault('ml'), true);
    await mgr.selectFont('ml', sulekha);
    assert.equal(mgr.isDefault('ml'), false);
    assert.equal(mgr.getActiveFont('ml').id, 'other-sulekha');

    const mgr2 = new FontPicker.FontManager();
    assert.equal(mgr2.getActiveFont('ml').id, 'other-sulekha');
    assert.deepEqual(JSON.parse(store.get('aa_fonts_v1')), { ml: 'other-sulekha' });

    const added = await mgr2.addAndSelectCustomInput('ml', 'https://example.com/TestFace.woff2');
    // Verify site-wide Latin CSS variable application across default, custom, and inherit modes.
    const cssProps = new Map();
    const prevDoc = globalThis.document;
    globalThis.document = {
      documentElement: {
        style: {
          setProperty: (k, v) => cssProps.set(k, v),
          removeProperty: (k) => cssProps.delete(k),
        },
        classList: { toggle: () => {} },
      },
    };
    try {
      const lora = FontPicker.CATALOGS.latin.find((f) => f.id === 'latin:lora');
      const match = FontPicker.CATALOGS.latin.find((f) => f.id === 'latin:match');
      const georgia = FontPicker.CATALOGS.latin.find((f) => f.id === 'latin:georgia');
      mgr2._applyCss('latin', lora);
      assert.equal(cssProps.get('--ocr-latin-font'), "'Lora'");
      assert.equal(cssProps.get('--ui-body-latin-font'), "'Lora'");
      assert.equal(cssProps.get('--ui-title-latin-font'), "'Lora'");
      assert.equal(cssProps.has('--font-title'), false);

      mgr2._applyCss('latin', match);
      assert.equal(cssProps.has('--ocr-latin-font'), false);
      assert.ok(cssProps.get('--font-body').includes('var(--ml-font-family)'));
      assert.ok(cssProps.get('--font-title').includes('var(--ml-font-family)'));
      assert.ok(cssProps.get('--ocr-font-family').includes('var(--ml-font-family)'));

      mgr2._applyCss('latin', georgia);
      assert.equal(cssProps.size, 0, 'returning to default Georgia clears all Latin CSS overrides');
    } finally {
      globalThis.document = prevDoc;
    }
    assert.equal(added.name, 'TestFace');
    assert.equal(mgr2.getActiveFont('ml').id, added.id);
    assert.equal(mgr2.removeCustomFont('ml', added.id), true);
    assert.equal(mgr2.getCustomFonts('ml').length, 0);
    await new Promise((r) => setImmediate(r));
    assert.equal(mgr2.isDefault('ml'), true);
  } finally {
    if (prevStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevStorage;
  }
});

check('v6 permalink extended 8-color palette round-trips while keeping 4-color tokens unchanged', () => {
  const b64u = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const headerTag = (tok) => b64u.indexOf(tok[1]) >>> 2;

  // Classic 4-color annotation stays on standard v6 tag (14 for gpura, not 15)
  const tok4 = PermV5.encodeV6Permalink(
    { itemId: '38871', page: 11, annotations: [{ page: 11, type: 'b', x1: 50, y1: 60, x2: 250, y2: 180, color: 't' }] },
    { sources: Sources }
  );
  assert.equal(PermV5.isV6Permalink(tok4), true);
  assert.equal(headerTag(tok4), 14);
  const dec4 = PermV5.decodeDocPermalinkAny(tok4, { sources: Sources, parser: P });
  assert.equal(dec4.version, 6);
  assert.equal(dec4.annotations[0].color, 't');

  // Single extended color (allSameColor) uses tag 15 and forces v6 for gpura items
  for (const col of ['g', 'b', 'p', 'm']) {
    const tok = PermV5.encodeDocPermalinkAny(
      { itemId: '38871', page: 5, annotations: [{ page: 5, type: 'u', x1: 20, y1: 40, x2: 300, y2: 40, color: col }] },
      { sources: Sources, parser: P }
    );
    assert.ok(tok.startsWith('~') && PermV5.isV6Permalink(tok));
    assert.equal(headerTag(tok), 15);
    const dec = PermV5.decodeDocPermalinkAny(tok, { sources: Sources, parser: P });
    assert.equal(dec.version, 6);
    assert.equal(dec.annotations[0].color, col);
  }

  // Mixed classic + extended colors on an external stateless item round-trip all 8 colors
  const allColors = ['r', 's', 't', 'k', 'g', 'b', 'p', 'm'];
  const mixedOpts = {
    itemId: 'ia:in.gov.ignca.23290',
    page: 2,
    stateless: true,
    annotations: allColors.map((color, i) => ({
      page: 2,
      type: i === 7 ? 't' : 'b',
      x1: 10 + i * 30,
      y1: 20,
      x2: 100 + i * 30,
      y2: 120,
      color,
      text: i === 7 ? 'ok' : undefined,
    })),
  };
  const mixTok = PermV5.encodeV6Permalink(mixedOpts, { sources: Sources });
  assert.equal(headerTag(mixTok), 15);
  const mixDec = PermV5.decodeV6Permalink(mixTok, Sources);
  assert.deepEqual(
    mixDec.annotations.map((a) => a.color),
    allColors
  );

  // Legacy v5 encoder stays strictly 2-bit and clamps extended color to 'r'
  const tok5 = PermV5.encodeV5Permalink(
    { itemId: 'ia:in.gov.ignca.23290', page: 1, annotations: [{ page: 1, type: 'b', x1: 10, y1: 10, x2: 200, y2: 200, color: 'm' }] },
    Sources
  );
  assert.equal(PermV5.decodeV5Permalink(tok5, Sources).annotations[0].color, 'r');
});

check('parseExternalUrl preserves explicit page on gpura.org URLs and omits when absent/invalid', () => {
  const withPage = Sources.parseExternalUrl(
    'https://gpura.org/items/2025-swargarani-church-silver-jubilee-souvenir/?page=58#reader'
  );
  assert.equal(withPage.ok, true);
  assert.equal(withPage.source, 'gpura');
  assert.equal(withPage.slug, '2025-swargarani-church-silver-jubilee-souvenir');
  assert.equal(withPage.page, 58);

  const legacyId = Sources.parseExternalUrl('https://www.gpura.org/item/38871?pg=12');
  assert.equal(legacyId.ok, true);
  assert.equal(legacyId.sourceId, '38871');
  assert.equal(legacyId.page, 12);

  const hashPage = Sources.parseExternalUrl('https://gpura.org/items/foo-bar/#page=7');
  assert.equal(hashPage.page, 7);

  const explicitOne = Sources.parseExternalUrl('https://gpura.org/items/foo-bar/?page=1');
  assert.equal(explicitOne.page, 1);

  const noPage = Sources.parseExternalUrl('https://gpura.org/items/foo-bar/#reader');
  assert.equal('page' in noPage, false);

  const zeroPage = Sources.parseExternalUrl('https://gpura.org/items/foo-bar/?page=0');
  assert.equal('page' in zeroPage, false);

  const badPage = Sources.parseExternalUrl('https://gpura.org/items/foo-bar/?page=abc');
  assert.equal('page' in badPage, false);

  const negPage = Sources.parseExternalUrl('https://gpura.org/items/foo-bar/?page=-3');
  assert.equal('page' in negPage, false);
});

check('gpura beta-offset permalink tokens decode and round-trip stably', () => {
  const dec1 = PermV5.decodeDocPermalinkAny('BMBY', { sources: Sources, parser: P });
  assert.equal(dec1.itemId, '1024620');
  assert.equal(dec1.source, 'gpura');
  assert.equal(dec1.page, 1);

  const dec58 = PermV5.decodeDocPermalinkAny('hMBZBg', { sources: Sources, parser: P });
  assert.equal(dec58.itemId, '1024620');
  assert.equal(dec58.source, 'gpura');
  assert.equal(dec58.page, 58);

  assert.equal(
    PermV5.encodeDocPermalinkAny({ itemId: '1024620', page: 1 }, { sources: Sources, parser: P }),
    'BMBY'
  );
  assert.equal(
    PermV5.encodeDocPermalinkAny({ itemId: '1024620', page: 58 }, { sources: Sources, parser: P }),
    'hMBZBg'
  );
});

check('formatCitation preserves simple citations and includes page, co-authors, shelfmark, DOI, and URN', () => {
  const simple = Sources.formatCitation({
    source: 'gpura',
    sourceId: '833',
    itemUrl: 'https://gpura.org/item/833',
    displayTitle: 'Sample Book',
    year: 1920,
    authors: ['A. Author'],
  });
  assert.equal(simple, 'A. Author. Sample Book (1920). Granthappura Digital Archive, https://gpura.org/item/833');

  const rich = Sources.formatCitation(
    {
      source: 'ia',
      sourceId: 'gundert-dict-1872',
      displayTitle: 'A Malayalam and English Dictionary',
      year: 1872,
      authors: ['Hermann Gundert', 'Ed. Two', 'Ed. Three', 'Ed. Four'],
      tueId: 'MaI780',
      doi: '10.20345/digitue.1234',
      urn: 'urn:nbn:de:bsz:21-dt-1234',
    },
    { page: 42 }
  );
  assert.ok(rich.startsWith('Hermann Gundert, Ed. Two, Ed. Three et al. A Malayalam and English Dictionary (1872), p. 42. '));
  assert.ok(rich.includes('UB Tübingen MaI780'));
  assert.ok(rich.includes('DOI: 10.20345/digitue.1234'));
  assert.ok(rich.includes('URN: urn:nbn:de:bsz:21-dt-1234'));
  assert.ok(rich.includes('https://archive.org/details/gundert-dict-1872'));
});

check('UI surface-budget guardrails hold for masthead, search bar, and viewer toolbar', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const appSrc = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

  const headerActions = html.match(/<div class="header-actions">([\s\S]*?)<\/div>/);
  assert.ok(headerActions, 'header-actions exists in index.html');
  const mastheadButtons = (headerActions[1].match(/<button\b/g) || []).length;
  assert.ok(mastheadButtons <= 3, `masthead buttons (${mastheadButtons}) must stay <= 3`);

  const searchRow = html.match(/<div class="search-input-row">([\s\S]*?)<\/div>/);
  assert.ok(searchRow, 'search-input-row exists in index.html');
  const inlineToggles = (searchRow[1].match(/class="[^"]*btn-mozhi-toggle[^"]*"/g) || []).length;
  assert.ok(inlineToggles <= 2, `search inline toggles (${inlineToggles}) must stay <= 2`);

  assert.ok(!html.includes('id="btn-history-back"'), 'redundant Back button removed from masthead');
  assert.ok(!html.includes('id="btn-open-url"'), 'redundant Open URL button removed from masthead');
  assert.ok(!html.includes('panel-stripe'), 'decorative panel-stripe dividers removed');
  assert.ok(html.includes('class="font-picker-popover site-font-pop"'), 'shared site font popover uses font-picker-popover class');

  const zoomBarMatch = appSrc.match(/<div class="iiif-zoom-bar"[\s\S]*?<div class="doc-more-menu/);
  assert.ok(zoomBarMatch, 'common viewer ribbon markup found in app.js');
  const scanHdrMatch = appSrc.match(/<div class="doc-pane-header doc-scan-header"[\s\S]*?<div class="doc-scan-body">/);
  assert.ok(scanHdrMatch, 'scan-specific ribbon markup found in app.js');
  const ocrHdrMatch = appSrc.match(/<div class="doc-pane-header doc-ocr-header"[\s\S]*?<div class="doc-ocr-search-wrap/);
  assert.ok(ocrHdrMatch, 'OCR-specific ribbon markup found in app.js');
  const cssSrc = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');

  // Ribbon 1 (common): document nav, thumbnails, inline Annotate on left; OCR pane toggle, fullscreen on right
  const navGroupMatch = zoomBarMatch[0].match(/<div class="doc-bar-nav-group">([\s\S]*?)<div class="doc-bar-tools-group">/);
  assert.ok(navGroupMatch, 'common ribbon left nav group found');
  assert.ok(navGroupMatch[1].includes('id="doc-strip-toggle-btn"'), 'Thumbnails toggle is on common ribbon left group');
  assert.ok(navGroupMatch[1].includes('id="doc-annot-toggle"'), 'Annotate toggle is on common ribbon left group');
  assert.ok(navGroupMatch[1].includes('id="doc-annot-bar"'), 'Annotate options expand inline inside common ribbon right of Annotate');
  assert.ok(navGroupMatch[1].includes('id="doc-annot-undo"') && navGroupMatch[1].includes('id="doc-annot-redo"'), 'Undo and Redo buttons are both inside inline Annotate controls');
  assert.ok(html.includes('src/viewer/annot_history.js'), 'index.html loads annot_history.js');
  assert.ok(
    navGroupMatch[1].indexOf('id="doc-strip-toggle-btn"') < navGroupMatch[1].indexOf('id="doc-annot-toggle"') &&
      navGroupMatch[1].indexOf('id="doc-annot-toggle"') < navGroupMatch[1].indexOf('id="doc-annot-bar"'),
    'Annotate sits last on the left side with its options opening to its right'
  );
  assert.ok(zoomBarMatch[0].includes('id="doc-ocr-toggle"'), 'OCR text pane toggle is on common ribbon');
  assert.ok(zoomBarMatch[0].includes('id="doc-fullscreen-btn"'), 'Fullscreen toggle is on common ribbon');
  assert.ok(!zoomBarMatch[0].includes('id="doc-rotate-left"'), 'Scan-only Rotate left is separated off common ribbon');
  assert.ok(!zoomBarMatch[0].includes('id="doc-adjust-toggle"'), 'Scan-only Adjust is separated off common ribbon');
  assert.ok(!zoomBarMatch[0].includes('id="doc-ocr-find-toggle"'), 'OCR-only Find is separated off common ribbon');
  const colorStripRule = cssSrc.match(/\.doc-annot-colors\s*\{[^}]*\}/);
  const colorBtnRule = cssSrc.match(/\.doc-color-btn\s*\{[^}]*\}/);
  assert.ok(colorStripRule && /gap:\s*0/.test(colorStripRule[0]), 'color swatches attach with zero gap');
  assert.ok(colorBtnRule && /width:\s*20px/.test(colorBtnRule[0]) && /height:\s*20px/.test(colorBtnRule[0]) && /border-radius:\s*0/.test(colorBtnRule[0]), 'color swatches render as attached 20x20 squares');

  // Ribbon 2 (scan): zoom +/-, separator, Fit, Rotate left/right, Adjust
  assert.ok(scanHdrMatch[0].includes('id="doc-zoom-out"') && scanHdrMatch[0].includes('id="doc-zoom-in"'), 'Zoom +/- is on scan ribbon');
  assert.ok(scanHdrMatch[0].includes('doc-bar-sep doc-zoom-sep') && scanHdrMatch[0].includes('id="doc-zoom-fit"'), 'Vertical separator between zoom +/- and Fit on scan ribbon');
  assert.ok(scanHdrMatch[0].includes('id="doc-rotate-left"') && scanHdrMatch[0].includes('id="doc-rotate-right"'), 'Rotate left/right are on scan ribbon');
  assert.ok(scanHdrMatch[0].includes('id="doc-adjust-toggle"'), 'Adjust scan is on scan ribbon');

  // Ribbon 3 (OCR): text size +/-, Find, Copy OCR, Script transliteration
  assert.ok(ocrHdrMatch[0].includes('id="doc-ocr-size-down"') && ocrHdrMatch[0].includes('id="doc-ocr-size-up"'), 'OCR font size +/- is on OCR ribbon');
  assert.ok(ocrHdrMatch[0].includes('id="doc-ocr-find-toggle"'), 'Find is on OCR ribbon');
  assert.ok(ocrHdrMatch[0].includes('id="doc-ocr-copy"'), 'Copy OCR is on OCR ribbon');
  assert.ok(ocrHdrMatch[0].includes('id="doc-script-btn"'), 'Script transliteration is on OCR ribbon');
  assert.ok(!appSrc.includes('id="doc-ocr-prev"') && !appSrc.includes('id="doc-ocr-next"'), 'redundant OCR prev/next nav buttons removed');
  assert.ok(!appSrc.includes('id="doc-font-btn"'), 'per-viewer Font button replaced by site-wide Font button');
  assert.ok(!appSrc.includes('id="doc-back-annot-pdf"'), 'redundant Annotate PDF footer button removed');

  const zoomBarZ = Number((cssSrc.match(/\.iiif-zoom-bar\s*\{[^}]*z-index:\s*(\d+)/) || [])[1] || 0);
  const paneHdrZ = Number((cssSrc.match(/\.doc-pane-header,\s*\n?\.doc-ocr-header\s*\{[^}]*z-index:\s*(\d+)/) || [])[1] || 0);
  assert.ok(zoomBarZ > paneHdrZ && paneHdrZ > 0, `common ribbon z-index (${zoomBarZ}) must exceed pane ribbon z-index (${paneHdrZ})`);
  const fitWeight = (cssSrc.match(/\.doc-fit-btn\s*\{[^}]*font-weight:\s*(\d+)/) || [])[1];
  assert.equal(fitWeight, '400', 'Fit button uses regular font weight like sibling toolbar buttons');
  const stageFlexRule = cssSrc.match(/#item-modal-backdrop > \.item-modal \.iiif-zoom-stage\s*\{[^}]*\}/);
  assert.ok(stageFlexRule && /position:\s*absolute/.test(stageFlexRule[0]) && /inset:\s*0/.test(stageFlexRule[0]), 'modal scan stage is pinned inside .doc-scan-body so tall scans scroll internally and hidden thumbnails reclaim height');
});

check('OCR Source classification, 2-axis filtering, per-copy isolation, and copy promotion', () => {
  const gpSarvam = { id: '38871', source: 'gpura', type: 'book', ocr: { p: 163, s: ['ml'], e: ['sarvam', 'tesseract', 'ai'] } };
  const iaTess = { id: 'ia:tess1', source: 'ia', type: 'book', ocr: { p: 200, s: ['ml'], e: ['tesseract'] } };
  const iaAbbyy = { id: 'ia:abb1', source: 'ia', type: 'book', ocr: { p: 180, s: ['en'], e: ['abbyy'] } };
  const iaMs = { id: 'ia:ms1', source: 'ia', type: 'manuscript', ocr: { p: 50, s: ['ml'], e: ['tesseract'] } };
  const wsCopy = { id: 'ws:w1', source: 'ws', type: 'book', ocr: { p: 120, s: ['ml'] } };
  const bsbCopy = { id: 'bsb:b1', source: 'bsb', type: 'book', ocr: { p: 300, s: ['en'] } };
  const imgOnly = { id: '99999', source: 'gpura', type: 'book', ocr: null };

  assert.deepEqual(P.classifyCopyOcrSources(gpSarvam), ['gpura-corpus', 'sarvam', 'tesseract', 'ai']);
  assert.deepEqual(P.classifyCopyOcrSources(iaTess), ['ia-auto', 'tesseract']);
  assert.deepEqual(P.classifyCopyOcrSources(iaAbbyy), ['ia-auto', 'abbyy']);
  assert.deepEqual(P.classifyCopyOcrSources(iaMs), []);
  assert.deepEqual(P.classifyCopyOcrSources(wsCopy), ['ws']);
  assert.deepEqual(P.classifyCopyOcrSources(bsbCopy), ['bsb']);
  assert.deepEqual(P.classifyCopyOcrSources(imgOnly), []);

  // Cross-axis AND: archive.org auto-OCR + Tesseract matches iaTess, not gpSarvam or iaAbbyy
  assert.equal(P.matchesOcrSourceFilter(iaTess, ['ia-auto', 'tesseract'], []), true);
  assert.equal(P.matchesOcrSourceFilter(gpSarvam, ['ia-auto', 'tesseract'], []), false);
  assert.equal(P.matchesOcrSourceFilter(iaAbbyy, ['ia-auto', 'tesseract'], []), false);

  // Intra-axis OR: Sarvam Vision OR ABBYY matches both gpSarvam and iaAbbyy
  assert.equal(P.matchesOcrSourceFilter(gpSarvam, ['sarvam', 'abbyy'], []), true);
  assert.equal(P.matchesOcrSourceFilter(iaAbbyy, ['sarvam', 'abbyy'], []), true);
  assert.equal(P.matchesOcrSourceFilter(iaTess, ['sarvam', 'abbyy'], []), false);

  // Per-copy isolation: a gpura scan with a gpura+tesseract sibling AND an ia+abbyy sibling
  // must NOT falsely match cross-axis `ia-auto` + `tesseract`!
  const gpNoOcr = { id: '12345', source: 'gpura', type: 'book', ocr: null };
  const cluster = [gpNoOcr, gpSarvam, iaAbbyy];
  gpNoOcr.editionCopies = cluster;
  gpSarvam.editionCopies = cluster;
  iaAbbyy.editionCopies = cluster;
  assert.equal(P.matchesOcrSourceFilter(gpNoOcr, ['ia-auto', 'tesseract'], []), false);
  assert.equal(P.matchesOcrSourceFilter(gpNoOcr, ['ia-auto', 'abbyy'], []), true);
  assert.equal(P.matchesOcrSourceFilter(gpNoOcr, ['gpura-corpus', 'sarvam'], []), true);

  // Exclusions keep an edition when a non-excluded OCR sibling survives, and exclude when only excluded OCR exists
  const wsIaCluster = [wsCopy, iaTess];
  wsCopy.editionCopies = wsIaCluster;
  iaTess.editionCopies = wsIaCluster;
  assert.equal(P.matchesOcrSourceFilter(wsCopy, [], ['ia-auto']), true);
  assert.equal(P.matchesOcrSourceFilter(iaTess, [], ['ia-auto']), false);
  assert.equal(P.matchesOcrSourceFilter(imgOnly, [], ['ia-auto']), true);
  const gpOnlyIaSib = { id: '54321', source: 'gpura', type: 'book', ocr: null };
  gpOnlyIaSib.editionCopies = [gpOnlyIaSib, iaTess];
  assert.equal(P.matchesOcrSourceFilter(gpOnlyIaSib, [], ['ia-auto']), false);

  // coalesceEditionCopies promotes the copy matching opts.ocrSources over default priority
  const coalescedIa = P.coalesceEditionCopies([wsCopy, iaTess], {
    preferOcr: true,
    ocrSources: ['ia-auto'],
  });
  assert.equal(coalescedIa.length, 1);
  assert.equal(coalescedIa[0].id, 'ia:tess1');

  // Grammar parsing: explicit prefixes and unambiguous phrases, while bare "sarvam" stays keyword
  const pSarvam = P.parseWithGrammar('ocr:sarvam');
  assert.deepEqual(pSarvam.ocrSources, ['sarvam']);
  assert.deepEqual(pSarvam.keywords, []);

  const pNegIa = P.parseWithGrammar('malayalam books without archive.org auto-ocr');
  assert.deepEqual(pNegIa.excludeOcrSources, ['ia-auto']);
  assert.deepEqual(pNegIa.languages, ['ml']);

  const pAbbyy = P.parseWithGrammar('abbyy finereader');
  assert.deepEqual(pAbbyy.ocrSources, ['abbyy']);

  const pBareSarvam = P.parseWithGrammar('sarvam');
  assert.deepEqual(pBareSarvam.ocrSources, []);
  assert.deepEqual(pBareSarvam.keywords, ['sarvam']);

  // IA external OCR provider formats engine labels cleanly
  const tessProv = Ocr.createExternalOcrProvider({
    kind: 'ia',
    id: 'test1',
    ocrEngine: 'tesseract 5.3.0-6-g76ae',
  });
  assert.equal(tessProv.sourceLabel, 'Internet Archive auto-OCR (Tesseract)');
  const abbyyProv = Ocr.createExternalOcrProvider({
    kind: 'ia',
    id: 'test2',
    ocrEngines: ['abbyy'],
  });
  assert.equal(abbyyProv.sourceLabel, 'Internet Archive auto-OCR (ABBYY FineReader)');
  const fallbackProv = Ocr.createExternalOcrProvider({
    kind: 'ia',
    id: 'test3',
    ocrEngine: 'tesseract 5.3.0: language not currently OCRable',
  });
  assert.equal(fallbackProv.sourceLabel, 'Internet Archive (auto-OCR)');

  // Real data/external_catalog.json has OCR engine tags populated
  const extData = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'data', 'external_catalog.json'), 'utf8')
  );
  const sarvamSlugs = Object.keys(extData.gpuraOcr || {}).filter((k) =>
    ((extData.gpuraOcr[k] && extData.gpuraOcr[k].e) || []).includes('sarvam')
  );
  assert.ok(sarvamSlugs.length >= 8, `expected >= 8 Sarvam books in gpuraOcr, got ${sarvamSlugs.length}`);
  const iaTessCount = (extData.items || []).filter(
    (x) => x.source === 'ia' && x.ocr && Array.isArray(x.ocr.e) && x.ocr.e.includes('tesseract')
  ).length;
  const iaAbbyyCount = (extData.items || []).filter(
    (x) => x.source === 'ia' && x.ocr && Array.isArray(x.ocr.e) && x.ocr.e.includes('abbyy')
  ).length;
  assert.ok(iaTessCount >= 1500, `expected >= 1500 IA Tesseract items, got ${iaTessCount}`);
  assert.ok(iaAbbyyCount >= 1500, `expected >= 1500 IA ABBYY items, got ${iaAbbyyCount}`);
});

check('Infinite annotation undo/redo history (500-step depth, branching, dedup, cross-page)', () => {
  const AnnotHistory = require('../src/viewer/annot_history.js');
  const h = AnnotHistory.createAnnotHistory([], 1);
  assert.equal(h.canUndo(), false);
  assert.equal(h.canRedo(), false);
  assert.equal(h.undo(1), null);
  assert.equal(h.redo(1), null);

  // 500-step stress test proving unbounded undo/redo depth
  const list = [];
  for (let i = 1; i <= 500; i++) {
    list.push({
      page: i <= 250 ? 1 : 5,
      type: 'b',
      x1: i,
      y1: i,
      x2: i + 20,
      y2: i + 20,
      color: i % 2 === 0 ? 'b' : 'r',
      ocrRange: { lineIdx: i, start: 0, end: 4 },
    });
    assert.equal(h.commit(list, i <= 250 ? 1 : 5), true);
  }
  assert.equal(h.undoCount(), 500);
  assert.equal(h.redoCount(), 0);

  // Mutating original list or nested ocrRange does not corrupt stored snapshots
  list[0].color = 'k';
  list[0].ocrRange.end = 999;

  // No-op commit with different object key order is ignored and preserves redo
  const step499 = h.undo(5);
  assert.equal(step499.annotations.length, 499);
  assert.equal(step499.targetPage, 5);
  assert.equal(h.redoCount(), 1);
  const reordered = step499.annotations.map((m) => ({
    color: m.color,
    y2: m.y2,
    x2: m.x2,
    y1: m.y1,
    x1: m.x1,
    type: m.type,
    page: m.page,
    ocrRange: { end: m.ocrRange.end, start: m.ocrRange.start, lineIdx: m.ocrRange.lineIdx },
  }));
  assert.equal(h.commit(reordered, 5), false);
  assert.equal(h.redoCount(), 1);

  // Undo remaining 499 steps all the way back to empty
  let lastRes = null;
  for (let i = 499; i >= 1; i--) {
    lastRes = h.undo(5);
    assert.equal(lastRes.annotations.length, i - 1);
    if (i <= 250) {
      assert.equal(lastRes.targetPage, 1, 'cross-page undo points to changed page 1');
    }
  }
  assert.equal(h.canUndo(), false);
  assert.equal(h.redoCount(), 500);

  // Redo all 500 steps forward and verify snapshot isolation preserved original mark 0
  for (let i = 1; i <= 500; i++) {
    const r = h.redo(1);
    assert.equal(r.annotations.length, i);
    if (i === 251) {
      assert.equal(r.targetPage, 5, 'cross-page redo points to changed page 5');
    }
    if (i === 500) {
      assert.equal(r.annotations[0].color, 'r');
      assert.equal(r.annotations[0].ocrRange.end, 4);
    }
  }
  assert.equal(h.canRedo(), false);
  assert.equal(h.undoCount(), 500);

  // Branch truncation: undo 3 steps then commit a new mark clears redo future
  h.undo(5);
  h.undo(5);
  const at497 = h.undo(5);
  assert.equal(h.redoCount(), 3);
  at497.annotations.push({ page: 9, type: 't', x1: 50, y1: 60, color: 'g', text: 'branch' });
  assert.equal(h.commit(at497.annotations, 9), true);
  assert.equal(h.canRedo(), false);
  assert.equal(h.redoCount(), 0);
  assert.equal(h.undoCount(), 498);

  // Reset wipes both stacks cleanly
  h.reset([], 1);
  assert.equal(h.canUndo(), false);
  assert.equal(h.canRedo(), false);
});

check('MarkdownOcr normalizes GitHub blob/raw/gist URLs and rejects unsafe schemes', () => {
  const gh = MarkdownOcr.normalizeMarkdownUrl(
    'https://github.com/cibu/corpus/blob/main/books/1912-angalasamrajyam.md'
  );
  assert.equal(gh.error, '');
  assert.equal(gh.url, 'https://raw.githubusercontent.com/cibu/corpus/main/books/1912-angalasamrajyam.md');
  assert.equal(gh.label, '1912-angalasamrajyam.md');

  const gist = MarkdownOcr.normalizeMarkdownUrl('https://gist.github.com/cibu/abc12345');
  assert.equal(gist.error, '');
  assert.equal(gist.url, 'https://gist.githubusercontent.com/cibu/abc12345/raw');

  assert.ok(MarkdownOcr.normalizeMarkdownUrl('javascript:alert(1)').error);
  assert.ok(MarkdownOcr.normalizeMarkdownUrl('').error);
});

check('MarkdownOcr parses multi-page malayalambooks format, tables, math, non-text bboxes, and multi-book files', () => {
  const sample = [
    '# oldfont_1912-angalasamrajyam',
    '',
    '<!--',
    'source run: malayalambooks-v14 (see config.yaml)',
    'pages: 9 (page ids are <slug>_p<NNN>; NNN+1 = PDF page number)',
    '-->',
    '',
    '## Page 1 of 9 `oldfont_1912-angalasamrajyam_p000`',
    '',
    '$$T 61 \\\\ R 12$$',
    '',
    '[Image bbox=142,0,1475,2272]',
    '',
    '---',
    '',
    '## Page 2 of 9 `oldfont_1912-angalasamrajyam_p001`',
    '',
    '---',
    '',
    '## Page 8 of 9 `oldfont_1912-angalasamrajyam_p007`',
    '',
    '<table><thead><tr><th colspan="2">പുരുഷന്മാർ</th></tr><tr><th>വയസ്സ്<br/>ക്രമം</th><th>നമ്പർ</th></tr></thead><tbody><tr><td>8</td><td>12</td></tr></tbody></table>',
    '',
    '---',
    '',
    '## Page 9 of 9 `oldfont_1912-angalasamrajyam_p008`',
    '',
    'മുഖവുര',
    '',
    '> കോഴ്സ് സവിശേഷത',
    'അച്ചടി',
    'ച്ചത് $\\frac{2 \\times 12}{8} = 3$',
    '',
    '[Diagram bbox=537,1424,614,1602]',
    '',
    '<table><tr><td></td><td></td></tr>',
    '',
    'താഴത്തെ വരി',
  ].join('\r\n');

  const parsed = MarkdownOcr.parseMarkdownOcr(sample, { fileName: '1912-angalasamrajyam.md' });
  assert.equal(parsed.books.length, 1);
  const b = parsed.books[0];
  assert.equal(b.sourceRun, 'malayalambooks-v14');
  assert.equal(b.totalDeclaredPages, 9);
  assert.deepEqual(b.pageNumbers, [1, 2, 8, 9]);
  assert.equal(b.inferredWidth, 1475);
  assert.equal(b.inferredHeight, 2272);

  // Page 1: display math split cleanly across \\ and [Image bbox=...] extracted out of text lines
  const p1 = b.pages.get(1);
  assert.deepEqual(
    p1.lines.map((l) => l.text),
    ['T 61', 'R 12']
  );
  assert.equal(p1.nonTextRegions.length, 1);
  assert.equal(p1.nonTextRegions[0].kind, 'image');

  // Page 2: blank page preserved
  assert.equal(b.pages.get(2).isBlank, true);
  assert.equal(b.pages.get(2).lines.length, 0);

  // Page 8: HTML table parsed with colspan, header flags, and <br/>
  const p8 = b.pages.get(8);
  assert.equal(p8.regions.length, 1);
  assert.equal(p8.regions[0].type, 'table');
  assert.equal(p8.regions[0].maxCols, 2);
  assert.equal(p8.lines.length, 3);
  assert.equal(p8.lines[0].cells[0].colspan, 2);
  assert.equal(p8.lines[0].cells[0].isHeader, true);
  assert.equal(p8.lines[1].text, 'വയസ്സ് ക്രമം\tനമ്പർ');
  assert.equal(p8.lines[2].text, '8\t12');

  // Page 9: physical line breaks preserved, inline math cleaned, blockquote marker stripped,
  // unclosed empty <table> does NOT swallow the paragraph below it
  const p9 = b.pages.get(9);
  assert.deepEqual(
    p9.lines.map((l) => l.text),
    ['മുഖവുര', 'കോഴ്സ് സവിശേഷത', 'അച്ചടി', 'ച്ചത് (2 × 12)/8 = 3', 'താഴത്തെ വരി']
  );

  // Concatenated multi-book file auto-selects matching slug
  const multi = [
    '# oldfont_1867-aadya-padangal',
    '## Page 1 of 2',
    'ആദ്യപാഠങ്ങൾ',
    '# oldfont_1956-thaklishasthram',
    '## Page 1 of 2',
    'തക്ലിശാസ്ത്രം',
  ].join('\n');
  const mp = MarkdownOcr.parseMarkdownOcr(multi, { matchSlug: '1956-thaklishasthram' });
  assert.equal(mp.books.length, 2);
  assert.equal(mp.defaultBookIdx, 1);

  // Generic single-page markdown
  const single = MarkdownOcr.parseMarkdownOcr('Line one\nLine two\n\nSecond paragraph');
  assert.equal(single.books[0].isSinglePage, true);
  assert.equal(single.books[0].pages.get(1).lines.length, 3);
});

check('MarkdownOcr detects single-column and 2-column ink bands and masks non-text diagrams', () => {
  const W = 400;
  const H = 600;
  // Build a yellowed/vignetted single-column scan with 10 text lines and a dark diagram block
  const gray = new Uint8ClampedArray(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      // Vignetted paper luminance between 175 and 230
      const vig = 228 - Math.round((Math.abs(x - W / 2) / (W / 2)) * 35);
      gray[y * W + x] = vig;
    }
  }
  const drawTextBand = (buf, x0, x1, y0, bh) => {
    for (let y = y0; y < y0 + bh; y++) {
      for (let x = x0; x < x1; x++) {
        // Dotted ink strokes mimicking letter strokes
        if ((x + y) % 3 !== 0) buf[y * W + x] = 45;
      }
    }
  };
  for (let i = 0; i < 8; i++) {
    drawTextBand(gray, 48, 345, 50 + i * 36, 16);
  }
  // Dark illustration block at bottom (normalized y: 0.65..0.92)
  for (let y = 390; y < 552; y++) {
    for (let x = 70; x < 330; x++) gray[y * W + x] = 55;
  }

  const res = MarkdownOcr.detectScanTextBandsFromGray(gray, W, H, {
    excludeRects: [[70 / W, 390 / H, 330 / W, 552 / H]],
  });
  assert.equal(res.single.length, 8, `expected 8 text bands after masking diagram, got ${res.single.length}`);
  assert.ok(res.single[0][1] >= 44 && res.single[0][1] <= 54);
  assert.ok(res.single[7][1] + res.single[7][3] < 360, 'masked diagram must not emit bands');

  // 2-column magazine layout with a clear vertical gutter in the center
  const gray2 = new Uint8ClampedArray(W * H).fill(232);
  for (let i = 0; i < 10; i++) {
    drawTextBand(gray2, 24, 178, 45 + i * 44, 16);
    drawTextBand(gray2, 222, 376, 45 + i * 44, 16);
  }
  const res2 = MarkdownOcr.detectScanTextBandsFromGray(gray2, W, H);
  assert.equal(res2.single.length, 10);
  assert.ok(Array.isArray(res2.twoCol) && res2.twoCol.length === 20, `expected 20 two-column bands, got ${res2.twoCol && res2.twoCol.length}`);
  assert.ok(res2.twoCol[0][0] < 100 && res2.twoCol[10][0] > 200, 'left column precedes right column');

  // Skewed (+1.5 deg) yellowed scan with reverse-side bleed-through between lines
  const SW = 500;
  const SH = 620;
  const skewed = new Uint8ClampedArray(SW * SH).fill(205);
  // Add faint bleed-through streaks (~25 gray levels darker than paper) between lines
  for (let y = 30; y < 560; y += 9) {
    for (let x = 40; x < 460; x++) {
      if ((x + y) % 4 === 0) skewed[y * SW + x] = 180;
    }
  }
  const slope = Math.tan((1.5 * Math.PI) / 180);
  for (let i = 0; i < 14; i++) {
    const baseY = 48 + i * 32;
    for (let x = 44; x < 456; x++) {
      const yShift = Math.round((x - SW / 2) * slope);
      for (let dy = 0; dy < 18; dy++) {
        const yy = baseY - yShift + dy;
        if (yy >= 0 && yy < SH && (x + dy) % 3 !== 0) {
          skewed[yy * SW + x] = 48;
        }
      }
    }
  }
  const resSkew = MarkdownOcr.detectScanTextBandsFromGray(skewed, SW, SH);
  assert.ok(Math.abs(resSkew.skewDeg - 1.5) <= 0.35, `expected ~1.5 deg skew, got ${resSkew.skewDeg}`);
  assert.equal(resSkew.single.length, 14, `expected 14 separated skewed lines, got ${resSkew.single.length}`);
  resSkew.single.forEach((b) => {
    assert.ok(b[2] >= 360 && b[3] <= 36, `each skewed line must stay full-width single-line, got ${JSON.stringify(b)}`);
  });
});

check('MarkdownOcr aligns pages across Tier 1 (OCR boxes), Tier 2 (scan bands), and Tier 3 (proportional)', async () => {
  const mdText = [
    '## Page 1 of 2',
    'മുഖവുര',
    'ആംഗലസാമ്രാജ്യം എന്ന സംസ്കൃതമഹാകാവ്യം',
    'അച്ചടിച്ചത് 1066 ആണ്ടിടയ്ക്കാണ്',
    'അതിൻെറ ഗുണങ്ങൾ കർണ്ണത്തെ പ്രാപിച്ച്',
  ].join('\n');
  const parsed = MarkdownOcr.parseMarkdownOcr(mdText, { fileName: 'test.md' });
  const mdPage = parsed.books[0].pages.get(1);

  // Tier 1: noisy built-in reference OCR boxes (line 3 missing in ref -> interpolated!)
  const refPage = {
    width: 1000,
    height: 1500,
    lines: [
      { id: 'r1', text: 'മുഖവുര', bbox: [380, 120, 220, 48] },
      { id: 'r2', text: 'ആംഗലസാമ്രാജ്യം എന്ന സംസ്കൃതമഹാകാവ്യം', bbox: [110, 220, 760, 44] },
      { id: 'r3', text: 'അതിന്റെ ഗുണങ്ങൾ കർണ്ണത്തെ പ്രാപിച്ചു', bbox: [112, 340, 740, 44] },
    ],
  };
  const t1 = MarkdownOcr.alignMarkdownPageToScan(mdPage, {
    refOcrPage: refPage,
    scanWidth: 2000,
    scanHeight: 3000,
  });
  assert.equal(t1.alignMode, 'ocr-boxes');
  assert.equal(t1.width, 2000);
  assert.equal(t1.height, 3000);
  assert.equal(t1.lines.length, 4);
  // Scaled 2x from ref coordinates and monotonically ordered (line 3 interpolated between line 2 and line 4)
  assert.equal(t1.lines[0].bbox[1], 240);
  assert.equal(t1.lines[1].bbox[1], 440);
  assert.ok(t1.lines[2].bbox[1] > 440 && t1.lines[2].bbox[1] < 680, 'unmatched line interpolated cleanly');
  assert.equal(t1.lines[3].bbox[1], 680);

  // Tier 2: visual scan ink bands
  const t2 = MarkdownOcr.alignMarkdownPageToScan(mdPage, {
    scanBands: {
      width: 500,
      height: 750,
      single: [
        [180, 60, 120, 24],
        [50, 120, 390, 22],
        [50, 155, 360, 22],
        [50, 190, 385, 22],
      ],
      twoCol: null,
    },
    scanWidth: 1000,
    scanHeight: 1500,
  });
  assert.equal(t2.alignMode, 'scan-lines');
  assert.equal(t2.lines[0].bbox[1], 120);
  assert.equal(t2.lines[3].bbox[1], 380);

  // Tier 3: proportional fallback with cover diagram exclusion
  const t3 = MarkdownOcr.alignMarkdownPageToScan(mdPage, {
    scanWidth: 1000,
    scanHeight: 1500,
  });
  assert.equal(t3.alignMode, 'proportional');
  assert.equal(t3.lines.length, 4);
  for (let i = 1; i < t3.lines.length; i++) {
    assert.ok(t3.lines[i].bbox[1] > t3.lines[i - 1].bbox[1], 'proportional boxes are strictly increasing in Y');
  }

  // Provider contract: loadBook, page offset, loadPage, and whole-book loadFullText
  const provider = MarkdownOcr.createMarkdownOcrProvider(parsed, {
    kind: 'url',
    fileName: 'test.md',
    url: 'https://raw.githubusercontent.com/u/r/main/test.md',
    pageOffset: 2,
    getScanInfo: async () => ({ scanWidth: 1000, scanHeight: 1500, scanBands: null }),
  });
  assert.equal(provider.trustTier, 'custom');
  const book = await provider.loadBook();
  assert.deepEqual(book.textCanvases, [3], 'page 1 shifted by offset +2 maps to canvas 3');
  const pg3 = await provider.loadPage(3);
  assert.equal(pg3.lines.length, 4);
  const full = await provider.loadFullText(book);
  assert.equal(full.length, 1);
  assert.equal(full[0].canvas, 3);
  assert.ok(full[0].text.includes('ആംഗലസാമ്രാജ്യം'));
});

check('Viewer wires custom Markdown OCR script, popover, table rows, and &ocr= URL persistence', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
  assert.ok(
    html.indexOf('src/viewer/markdown_ocr.js') > 0 &&
      html.indexOf('src/viewer/markdown_ocr.js') < html.indexOf('src="app.js"'),
    'markdown_ocr.js must load before app.js'
  );
  assert.ok(app.includes('id="doc-ocr-src-wrap"'), 'OCR ribbon must include source/md loader control');
  assert.ok(app.includes('ocrMdUrl'), 'deep link parsing/encoding must carry &ocr= URL');
  assert.ok(css.includes('.ocr-table-row') && css.includes('.doc-ocr-src-pop'), 'CSS must style table rows and source popover');
  assert.ok(
    app.includes('lastReturnedItemId') && app.includes('highlightReturnedListingRow'),
    'app.js must track and highlight the returned listing row on Back to listing'
  );
  assert.ok(
    css.includes('.is-returned-row') && css.includes('.is-returned-card'),
    'CSS must style returned listing rows and cover cards'
  );
  assert.ok(
    app.includes('facetScrollTopByKey') && app.includes('readPreservedFacetScroll'),
    'app.js must preserve scrollTop across facet donut/mosaic/bar re-renders'
  );
  assert.ok(
    /facetKey:\s*'lang'[\s\S]{0,120}widget:\s*'mosaic'/.test(app) &&
      /facetKey:\s*'source'[\s\S]{0,120}widget:\s*'mosaic'/.test(app) &&
      /facetKey:\s*'script'[\s\S]{0,120}widget:\s*'mosaic'/.test(app) &&
      /facetKey:\s*'pages'[\s\S]{0,120}widget:\s*'mosaic'/.test(app),
    'Languages, Sources, Scripts, and Pages facets must use the two-column mosaic widget'
  );
  assert.ok(!/facetKey:\s*'author'/.test(app), 'Top Authors facet must be removed');
  assert.ok(
    app.includes('switchableSpecs') && app.includes('hidden disabled selected'),
    'Facet pulldown menu must omit already-displayed criteria'
  );
  assert.ok(
    app.includes('pushClusterBucket') && app.includes('untypedOnlyClusters'),
    'Facet counts and extra-untyped pill must deduplicate by edition cluster to match result counts'
  );
});

check('New open archives (vatlib, cudl, srite, rijks): registry, URL parsing, v6 stateless & catalog permalinks, inline OCR', async () => {
  // 1. URL canonicalization & manifest links
  const vat = Sources.parseExternalUrl('https://digi.vatlib.it/view/MSS_Borg.ind.21');
  assert.equal(vat.ok, true);
  assert.equal(vat.source, 'vatlib');
  assert.equal(vat.sourceId, 'Borg.ind.21');
  assert.equal(vat.manifestUrl, 'https://digi.vatlib.it/iiif/MSS_Borg.ind.21/manifest.json');

  const cudl = Sources.parseExternalUrl('https://cudl.lib.cam.ac.uk/view/MS-OO-00001-00001');
  assert.equal(cudl.ok, true);
  assert.equal(cudl.source, 'cudl');
  assert.equal(cudl.sourceId, 'MS-OO-00001-00001');
  assert.equal(cudl.manifestUrl, 'https://cudl.lib.cam.ac.uk/iiif/MS-OO-00001-00001');

  const sriteUrl = Sources.parseExternalUrl('https://syriac.srite.at/wp-json/tainacan/v2/items/462');
  assert.equal(sriteUrl.ok, true);
  assert.equal(sriteUrl.source, 'srite');
  assert.equal(sriteUrl.sourceId, 'syriac:462');
  assert.equal(Sources.getArchiveLink({ source: 'srite', sourceId: 'hebrew:14781' }).label, 'hebrew.srite.at');
  assert.equal(Sources.getArchiveLink({ source: 'rijks', sourceId: 'RM0001.COLLECT.231905' }).label, 'rijksmuseum.nl');

  // 2. v6 stateless permalink round-trip for sources with v5Kind: null (kind=15 escape)
  for (const [src, sid] of [
    ['vatlib', 'Borg.ind.21'],
    ['cudl', 'MS-OO-00001-00001'],
    ['srite', 'syriac:462'],
    ['rijks', 'RM0001.COLLECT.231905'],
  ]) {
    const tok = PermV5.encodeV6Permalink(
      { source: src, sourceId: sid, page: 3, rotation: 90, stateless: true },
      { sources: Sources }
    );
    assert.ok(tok.startsWith('~'), `${src} stateless v6 token emitted`);
    const dec = PermV5.decodeV6Permalink(tok, Sources);
    assert.equal(dec.source, src);
    assert.equal(dec.sourceId, sid);
    assert.equal(dec.page, 3);
    assert.equal(dec.rotation, 90);
  }

  // 3. Inline OCR provider (SRITE scholarly editions & translations)
  const inlineProv = Ocr.createExternalOcrProvider({
    kind: 'inline',
    id: 'srite:syriac:462',
    sourceLabel: 'SRITE Edition & Translation',
    srcTag: 'srite-text',
    sharedText: 'ܒܫܢܬ ܐܦܢܘ\n\nEnglish translation:\nIn the year 1856 of Christ',
    totalPages: 4,
    defaultExpanded: true,
  });
  assert.equal(inlineProv.trustTier, 'proofread');
  const book = await inlineProv.loadBook();
  assert.deepEqual(book.textCanvases, [1, 2, 3, 4]);
  const pg2 = await inlineProv.loadPage(2);
  assert.equal(pg2.lines.length, 3);
  assert.equal(pg2.lines[0].src, 'srite-text');
  const full = await inlineProv.loadFullText(book);
  assert.equal(full.length, 1);
  assert.ok(full[0].text.includes('1856'));

  // 4. Google lh3 image width sizing & thumbUrl fallback in buildPageImageUrl
  const rijksPg = { base: '', staticUrl: 'https://lh3.ggpht.com/abc=s0', googleImgBase: 'https://lh3.ggpht.com/abc' };
  assert.equal(Iiif.buildPageImageUrl(rijksPg, 320), 'https://lh3.ggpht.com/abc=w320');
  assert.equal(Iiif.buildPageImageUrl(rijksPg, 'max'), 'https://lh3.ggpht.com/abc=s0');
  const sritePg = { base: '', staticUrl: 'https://syriac.srite.at/full.jpg', thumbUrl: 'https://syriac.srite.at/med.jpg' };
  assert.equal(Iiif.buildPageImageUrl(sritePg, 240), 'https://syriac.srite.at/med.jpg');
  assert.equal(Iiif.buildPageImageUrl(sritePg, 1200), 'https://syriac.srite.at/full.jpg');

  // 5. Wikimedia Commons multi-image category (`commons:cat:<Category>`) link, URL parse & folio sort
  const catParsed = Sources.parseExternalUrl('https://commons.wikimedia.org/wiki/Category:Karshoni_manuscripts');
  assert.equal(catParsed.ok, true);
  assert.equal(catParsed.source, 'commons');
  assert.equal(catParsed.sourceId, 'cat:Karshoni_manuscripts');
  assert.equal(
    Sources.getArchiveLink({ source: 'commons', sourceId: 'cat:Karshoni_manuscripts' }).url,
    'https://commons.wikimedia.org/wiki/Category:Karshoni_manuscripts'
  );
  const sortedCat = Docs.sortCommonsCategoryFiles([
    { title: 'File:MS Syriaque 186 Folio Tharisappally Plates Karshon Transcript 1601 03.jpg' },
    { title: 'File:MS Syriaque 186 Folio Tharisappally Plates Karshon Transcript 1601 02.jpg' },
    { title: 'File:MS Syriaque 186 Folio Tharisappally Plates Karshon Transcript 1601.jpg' },
    { title: 'File:MS Syriaque 186 Folio Tharisappally Plates Karshon Transcript 1601 07.jpg' },
  ]);
  assert.deepEqual(
    sortedCat.map((x) => x.title),
    [
      'File:MS Syriaque 186 Folio Tharisappally Plates Karshon Transcript 1601.jpg',
      'File:MS Syriaque 186 Folio Tharisappally Plates Karshon Transcript 1601 02.jpg',
      'File:MS Syriaque 186 Folio Tharisappally Plates Karshon Transcript 1601 03.jpg',
      'File:MS Syriaque 186 Folio Tharisappally Plates Karshon Transcript 1601 07.jpg',
    ]
  );
});

check('ScrollPageTurn handles 3-page continuous promotion, 0px scroll anchoring, and resolution-smart IIIF cache hits', () => {
  // 1. Edge measurement & resolution normalization
  assert.equal(ScrollPageTurn.normalizeResScore('max'), Infinity);
  assert.equal(ScrollPageTurn.normalizeResScore(2400), 2400);
  const mid = ScrollPageTurn.measureScrollEdges({ scrollTop: 200, scrollHeight: 1400, clientHeight: 700 });
  assert.deepEqual(mid, { maxScroll: 700, scrollable: true, atTop: false, atBottom: false });

  // 2. Continuous promotion decision with hysteresis (client coords)
  // stageTop=100, clientHeight=800 -> viewMid=500, default hysteresis=20
  assert.equal(
    ScrollPageTurn.decideContinuousPromotion({
      stageTop: 100, clientHeight: 800, hasPrev: true, hasNext: true, prevBottom: 80, nextTop: 510,
    }),
    0,
    'stays on active page while next page top is below viewport midpoint'
  );
  assert.equal(
    ScrollPageTurn.decideContinuousPromotion({
      stageTop: 100, clientHeight: 800, hasPrev: true, hasNext: true, prevBottom: 80, nextTop: 485,
    }),
    0,
    'respects 20px hysteresis band around viewport midpoint'
  );
  assert.equal(
    ScrollPageTurn.decideContinuousPromotion({
      stageTop: 100, clientHeight: 800, hasPrev: true, hasNext: true, prevBottom: 80, nextTop: 475,
    }),
    1,
    'promotes next page once its top glides past viewMid - hysteresis'
  );
  assert.equal(
    ScrollPageTurn.decideContinuousPromotion({
      stageTop: 100, clientHeight: 800, hasPrev: true, hasNext: true, prevBottom: 525, nextTop: 1700,
    }),
    -1,
    'promotes previous page once its bottom glides past viewMid + hysteresis'
  );
  assert.equal(
    ScrollPageTurn.decideContinuousPromotion({
      stageTop: 100, clientHeight: 800, hasPrev: false, hasNext: false, prevBottom: 525, nextTop: 475,
    }),
    0,
    'never promotes when neighbor slot is hidden'
  );

  // 3. Zero-pixel-shift scroll anchoring across unequal page heights & page-1 boundary
  // Unequal heights: prev=400, active=1600, next=1200, gap=28; stageTop=100, scrollTop=1690 -> nextTop=478 (delta=+378)
  // After promotion: prev=1600, active(was next) starts at scroll-space 1640 -> newSurfaceTop=100+(1640-1690)=50
  const promotedDown = ScrollPageTurn.computePromotedScrollTop({
    stageTop: 100,
    desiredClientDelta: 378,
    newSurfaceTop: 50,
    currentScrollTop: 1690,
  });
  assert.equal(promotedDown, 1262, 'active page stays at exact client pixel 478 (100 + 1640 - 1262 = 478)');

  // Scrolling UP into Page 1 (prev hides, newSurfaceTop in scroll-space = 12)
  // Before promotion: prev(Page 1) top was at client -300 (desiredClientDelta = -400), currentScrollTop = 412
  const promotedUpToPage1 = ScrollPageTurn.computePromotedScrollTop({
    stageTop: 100,
    desiredClientDelta: -400,
    newSurfaceTop: 100 + (12 - 412),
    currentScrollTop: 412,
  });
  assert.equal(promotedUpToPage1, 412, 'Page 1 stays at exact client pixel -300 with zero jump');

  // 4. Resolution-smart IIIF cache lookup eliminates zoom-change cache misses & loading banners
  const mkImg = (w, complete = true) => ({ naturalWidth: w, naturalHeight: Math.round(w * 1.4), complete });
  const entries = [
    { url: 'u/p5/1100', idx: 5, res: 1100, img: mkImg(1100) },
    { url: 'u/p6/2400', idx: 6, res: 2400, img: mkImg(2400) },
    { url: 'u/p7/1100', idx: 7, res: 1100, img: mkImg(0, false) }, // incomplete image ignored
  ];
  // Exact match -> 0ms hit, no upgrade
  const exact = ScrollPageTurn.selectBestCachedIiif(entries, 5, 'u/p5/1100', 1100);
  assert.equal(exact.entry.url, 'u/p5/1100');
  assert.equal(exact.needsUpgrade, false);
  // Requesting 1100 when 2400 is already cached -> uses 2400 directly, no downgrade fetch or loader
  const sharper = ScrollPageTurn.selectBestCachedIiif(entries, 6, 'u/p6/1100', 1100);
  assert.equal(sharper.entry.url, 'u/p6/2400');
  assert.equal(sharper.needsUpgrade, false);
  // Requesting 2400 when 1100 is cached -> serves 1100 immediately (0ms, no loader) and flags silent upgrade
  const upgrade = ScrollPageTurn.selectBestCachedIiif(entries, 5, 'u/p5/2400', 2400);
  assert.equal(upgrade.entry.url, 'u/p5/1100');
  assert.equal(upgrade.needsUpgrade, true);
  // Incomplete or missing page -> null
  assert.equal(ScrollPageTurn.selectBestCachedIiif(entries, 7, 'u/p7/1100', 1100), null);
  assert.equal(ScrollPageTurn.selectBestCachedIiif(entries, 99, 'u/p99/1100', 1100), null);

  // 5. Immediate neighbor ordering respects browse direction and clamps at book ends
  assert.deepEqual(ScrollPageTurn.computeImmediateNeighbors(5, 20, 1), [6, 4]);
  assert.deepEqual(ScrollPageTurn.computeImmediateNeighbors(5, 20, -1), [4, 6]);
  assert.deepEqual(ScrollPageTurn.computeImmediateNeighbors(0, 20, 1), [1]);
  assert.deepEqual(ScrollPageTurn.computeImmediateNeighbors(19, 20, 1), [18]);
  assert.deepEqual(ScrollPageTurn.computeImmediateNeighbors(0, 1, 1), []);

  // 6. Static wiring checks across index.html, app.js, and style.css
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
  assert.ok(html.includes('src="src/viewer/scroll_page_turn.js"'), 'index.html must load scroll_page_turn.js');
  assert.ok(app.includes('id="doc-neighbor-prev"') && app.includes('id="doc-neighbor-next"'), 'viewer markup must include prev/next neighbor slots');
  assert.ok(app.includes('decideContinuousPromotion') && app.includes('computePromotedScrollTop'), 'app.js must wire continuous 3-page promotion');
  assert.ok(app.includes('selectBestCachedIiif'), 'app.js must wire resolution-smart IIIF cache lookup');
  assert.ok(css.includes('overflow-anchor: none'), 'iiif-zoom-stage must disable native overflow-anchor to prevent double compensation');
  assert.ok(css.includes('.doc-neighbor-surface') && css.includes('.doc-page-divider'), 'style.css must style neighbor pages and dividers');
  assert.ok(app.includes('id="doc-fs-reveal-pill"') && app.includes('id="doc-fs-scan-tools-btn"'), 'mobile fullscreen must expose compact scan-tools toggle and reveal pill');
  assert.ok(app.includes('buildPageImageUrl(pageObj, \'max\', { isMobile: false })'), 'fetchIiifImage must fall back to un-capped max URL on mobile IIIF v3 400s');
  assert.ok(css.includes('.is-fs-chrome-hidden') && css.includes('.is-mob-scan-hdr-open'), 'style.css must support minimal mobile fullscreen scaffolding and toolbar hide');

  // 7. Mobile two-finger pinch placement & single-owner scroll hand-off
  const base400 = {
    zoom: 100,
    width: 400,
    height: 640,
    above: 660,
    below: 660,
    padLeft: 0,
    padRight: 0,
    padTop: 0,
    padBottom: 0,
    viewW: 400,
    viewH: 700,
  };
  const midGrip = ScrollPageTurn.takePinchGrip({
    midX: 200,
    midY: 320,
    dist: 80,
    page: { left: 0, top: 0, width: 400, height: 640 },
    zoom: 100,
  });
  assert.equal(midGrip.rx, 0.5);
  assert.equal(midGrip.ry, 0.5);
  const zoomedIn = ScrollPageTurn.placePinchedPage({
    grip: midGrip,
    base: base400,
    dist: 200, // 2.5x
    midX: 200,
    midY: 320,
    minPct: 50,
    maxPct: 2000,
  });
  assert.equal(zoomedIn.zoom, 250);
  assert.equal(zoomedIn.scale, 2.5);
  assert.equal(Math.round(zoomedIn.left), -300);
  assert.equal(Math.round(zoomedIn.top), -480);
  assert.equal(Math.round(zoomedIn.left + midGrip.rx * 400 * zoomedIn.scale), 200);
  assert.equal(Math.round(zoomedIn.top + midGrip.ry * 640 * zoomedIn.scale), 320);

  // Edge clamping: Page 1 (above = 0) never pulls past top edge, bottom-right stays reachable
  const page1Base = { ...base400, above: 0, below: 0 };
  const topGrip = ScrollPageTurn.takePinchGrip({
    midX: 200,
    midY: 32,
    dist: 80,
    page: { left: 0, top: 0, width: 400, height: 640 },
    zoom: 100,
  });
  const topClamped = ScrollPageTurn.placePinchedPage({
    grip: topGrip,
    base: page1Base,
    dist: 160,
    midX: 200,
    midY: 300,
    minPct: 50,
    maxPct: 2000,
  });
  assert.equal(topClamped.top, 0, 'top edge stays pinned at padTop with no unreachable overscroll');
  const bottomRightClamped = ScrollPageTurn.placePinchedPage({
    grip: ScrollPageTurn.takePinchGrip({
      midX: 390,
      midY: 630,
      dist: 80,
      page: { left: 0, top: 0, width: 400, height: 640 },
      zoom: 100,
    }),
    base: page1Base,
    dist: 160,
    midX: 50,
    midY: 50,
    minPct: 50,
    maxPct: 2000,
  });
  assert.equal(bottomRightClamped.left, -400, 'right edge stays within reachable scrollLeft');
  assert.equal(bottomRightClamped.top, 700 - 1280, 'bottom edge stays within reachable scrollTop');

  // Zooming out below 100% centers the page horizontally
  const zoomedOut = ScrollPageTurn.placePinchedPage({
    grip: midGrip,
    base: { ...base400, padLeft: 12, padRight: 12, width: 376 },
    dist: 48, // 60%
    midX: 200,
    midY: 320,
    minPct: 50,
    maxPct: 2000,
  });
  assert.equal(Math.round(zoomedOut.zoom), 60);
  assert.ok(Math.abs(zoomedOut.left - (12 + (376 - 376 * 0.6) / 2)) < 0.01, 'sub-100% page stays horizontally centered');

  // Re-grip continuity: lifting one finger and putting another pair down causes 0px jump
  const reGrip = ScrollPageTurn.takePinchGrip({
    midX: 140,
    midY: 410,
    dist: 90,
    page: { left: zoomedIn.left, top: zoomedIn.top, width: 400 * zoomedIn.scale, height: 640 * zoomedIn.scale },
    zoom: zoomedIn.zoom,
  });
  const afterReGrip = ScrollPageTurn.placePinchedPage({
    grip: reGrip,
    base: base400,
    dist: 90,
    midX: 140,
    midY: 410,
    minPct: 50,
    maxPct: 2000,
  });
  assert.ok(Math.abs(afterReGrip.left - zoomedIn.left) < 0.01 && Math.abs(afterReGrip.top - zoomedIn.top) < 0.01, 're-grip keeps exact screen position');

  // Single-owner scroll hand-off wiring (and old compensation locks removed)
  assert.ok(
    app.includes('takeStageScroll') &&
      app.includes('handBackStageScroll') &&
      app.includes('setStageScroll') &&
      app.includes('takePinchGrip') &&
      app.includes('placePinchedPage') &&
      app.includes('beginTouchPinch') &&
      app.includes('moveTouchPinch') &&
      app.includes('finishTouchPinch'),
    'app.js must wire single-owner scroll hand-off and strip-level pinch placement'
  );
  for (const stale of ['pinchCommitLock', 'waitingAllUp', 'sawNativeScroll', 'reapplyActivePinchTransform', 'suppressGestureUntil', 'pinchAllUpTimer']) {
    assert.ok(!app.includes(stale), `stale ad-hoc pinch lock must be removed: ${stale}`);
  }
  assert.ok(css.includes('.iiif-zoom-stage.is-scroll-held') && css.includes('var(--page-zoom'), 'style.css must define single-owner scroll hold and zoom-scaled page dividers');
  // Reduced-motion CSS must never set a non-zero transition-duration (such as 0.01ms) on `*`,
  // which activates `transition-property: all` on every element and makes getBoundingClientRect()
  // return stale width/transform during synchronous pinch commit and zoom anchoring.
  assert.ok(!/transition-duration:\s*0\.0\d*ms/.test(css), 'style.css must not use non-zero reduced-motion transition-duration on *');
  const rmIdx = css.lastIndexOf('@media (prefers-reduced-motion: reduce)');
  assert.ok(rmIdx >= 0 && css.slice(rmIdx, rmIdx + 400).includes('transition: none !important'), 'reduced-motion rule must disable transitions synchronously via transition: none !important');
});

Promise.all(pendingChecks).then(
  () => console.log(`PASS: ${passed}/${passed} multi-archive module assertions passed.`),
  (err) => {
    console.error(err);
    process.exit(1);
  }
);
