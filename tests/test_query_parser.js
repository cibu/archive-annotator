const assert = require('node:assert/strict');
const P = require('../query_parser.js');

// 1. Natural-language bibliographic query parsing
const cases = [
  {
    q: 'all the books from 1896 onwards for 10 years in the increasing time order',
    expect: {
      types: ['book'],
      yearMin: 1896,
      yearMax: 1905,
      yearSpanAltMax: 1906,
      sortBy: 'year',
      sortOrder: 'asc',
      keywords: [],
    },
  },
  {
    q: 'periodicals between 1920 and 1935 newest first',
    expect: {
      types: ['periodical'],
      yearMin: 1920,
      yearMax: 1935,
      sortBy: 'year',
      sortOrder: 'desc',
      keywords: [],
    },
  },
  {
    q: 'English books before 1900 in chronological order',
    expect: {
      types: ['book'],
      languages: ['en'],
      yearMin: null,
      yearMax: 1899,
      sortBy: 'year',
      sortOrder: 'asc',
      keywords: [],
    },
  },
  {
    q: 'Malayalam books by Hermann Gundert',
    expect: {
      types: ['book'],
      languages: ['ml'],
      authorQuery: 'Hermann Gundert',
      keywords: [],
    },
  },
  {
    q: 'oldest 15 Sanskrit manuscripts',
    expect: {
      types: ['manuscript'],
      languages: ['sa'],
      limit: 15,
      sortBy: 'year',
      sortOrder: 'asc',
      keywords: [],
    },
  },
  {
    q: 'magazines from the 1920s about women',
    expect: {
      types: ['periodical'],
      yearMin: 1920,
      yearMax: 1929,
      keywords: ['women'],
    },
  },
  {
    q: 'late 19th century books on dictionary',
    expect: {
      types: ['book'],
      yearMin: 1867,
      yearMax: 1900,
      keywords: ['dictionary'],
    },
  },
  {
    q: 'non-Malayalam books from 1850 to 1900 alphabetically',
    expect: {
      types: ['book'],
      excludeLanguages: ['ml'],
      yearMin: 1850,
      yearMax: 1900,
      sortBy: 'title',
      sortOrder: 'asc',
      keywords: [],
    },
  },
  {
    q: 'books from Kollavarsham 1071 onwards for a decade',
    expect: {
      types: ['book'],
      yearMin: 1896,
      yearMax: 1905,
      kollavarshamNote: 'ME 1071 = CE 1896',
      keywords: [],
    },
  },
  {
    q: '10 years before 1947 newspapers',
    expect: {
      types: ['newspaper'],
      yearMin: 1937,
      yearMax: 1946,
      keywords: [],
    },
  },
  {
    q: 'books and periodicals after 1950 and up to 1960 in decreasing time order',
    expect: {
      types: ['book', 'periodical'],
      yearMin: 1951,
      yearMax: 1960,
      sortBy: 'year',
      sortOrder: 'desc',
      keywords: [],
    },
  },
  {
    q: '1897 സഭാപ്രാർത്ഥനാ പുസ്തകങ്ങൾ',
    expect: {
      types: ['book'],
      yearMin: 1897,
      yearMax: 1897,
      keywords: ['സഭാപ്രാർത്ഥനാ'],
    },
  },
  {
    q: 'books written by gundert in 1800s',
    expect: {
      types: ['book'],
      yearMin: 1800,
      yearMax: 1899,
      yearSpanAltMax: 1809,
      authorQuery: 'gundert',
      keywords: [],
    },
  },
  {
    q: 'first book written by gundert',
    expect: {
      types: ['book'],
      authorQuery: 'gundert',
      sortBy: 'year',
      sortOrder: 'asc',
      limit: 1,
      keywords: [],
    },
  },
  {
    q: 'what is the oldest Malayalam book by gundert?',
    expect: {
      types: ['book'],
      languages: ['ml'],
      authorQuery: 'gundert',
      sortBy: 'year',
      sortOrder: 'asc',
      limit: 1,
      keywords: [],
    },
  },
  {
    q: 'latest book written by kerala varma',
    expect: {
      types: ['book'],
      authorQuery: 'kerala varma',
      sortBy: 'year',
      sortOrder: 'desc',
      limit: 1,
      keywords: [],
    },
  },
  {
    q: 'oldest books by gundert in late 1800s',
    expect: {
      types: ['book'],
      authorQuery: 'gundert',
      yearMin: 1867,
      yearMax: 1899,
      sortBy: 'year',
      sortOrder: 'asc',
      limit: null,
      keywords: [],
    },
  },
  {
    q: 'first five periodicals in 1900s',
    expect: {
      types: ['periodical'],
      yearMin: 1900,
      yearMax: 1999,
      sortBy: 'year',
      sortOrder: 'asc',
      limit: 5,
      keywords: [],
    },
  },
  {
    q: "gundert's books",
    expect: {
      types: ['book'],
      keywords: ['gundert'],
    },
  },
  {
    q: 'books over 300 pages before 1900',
    expect: {
      types: ['book'],
      pagesMin: 301,
      pagesMax: null,
      yearMax: 1899,
      keywords: [],
    },
  },
  {
    q: 'Malayalam periodicals under 30 pages in 1890s',
    expect: {
      types: ['periodical'],
      languages: ['ml'],
      pagesMin: null,
      pagesMax: 29,
      yearMin: 1890,
      yearMax: 1899,
      keywords: [],
    },
  },
  {
    q: 'books between 100 and 250 pages',
    expect: {
      types: ['book'],
      pagesMin: 100,
      pagesMax: 250,
      keywords: [],
    },
  },
  {
    q: 'longest 10 Malayalam books before 1920',
    expect: {
      types: ['book'],
      languages: ['ml'],
      yearMax: 1919,
      sortBy: 'pages',
      sortOrder: 'desc',
      limit: 10,
      keywords: [],
    },
  },
  {
    q: 'shortest Malayalam book',
    expect: {
      types: ['book'],
      languages: ['ml'],
      sortBy: 'pages',
      sortOrder: 'asc',
      limit: 1,
      keywords: [],
    },
  },
  {
    q: 'recently added Malayalam books',
    expect: {
      types: ['book'],
      languages: ['ml'],
      sortBy: 'added',
      sortOrder: 'desc',
      keywords: [],
    },
  },
  {
    q: 'textbooks before 1950 oldest first',
    expect: {
      collections: ['52'],
      yearMax: 1949,
      sortBy: 'year',
      sortOrder: 'asc',
      keywords: [],
    },
  },
  {
    q: 'Malayalam novels over 200 pages before 1960',
    expect: {
      collections: ['86'],
      pagesMin: 201,
      yearMax: 1959,
      keywords: [],
    },
  },
  {
    q: 'film songbooks from 1950 to 1970 oldest first',
    expect: {
      collections: ['58'],
      types: [],
      yearMin: 1950,
      yearMax: 1970,
      sortBy: 'year',
      sortOrder: 'asc',
      keywords: [],
    },
  },
  {
    q: 'Gundert Legacy Project before 1900 oldest first',
    expect: {
      collections: ['63'],
      yearMax: 1899,
      sortBy: 'year',
      sortOrder: 'asc',
      keywords: [],
    },
  },
  {
    q: 'bilingual books before 1900 oldest first',
    expect: {
      types: ['book'],
      multilingual: true,
      yearMax: 1899,
      sortBy: 'year',
      sortOrder: 'asc',
      keywords: [],
    },
  },
  {
    q: 'rare documents oldest first',
    expect: {
      collections: ['902'],
      types: [],
      sortBy: 'year',
      sortOrder: 'asc',
      keywords: [],
    },
  },
  {
    q: 'featured books',
    expect: {
      collections: ['901'],
      types: ['book'],
      keywords: [],
    },
  },
  {
    q: 'oldest rare document',
    expect: {
      collections: ['902'],
      sortBy: 'year',
      sortOrder: 'asc',
      limit: 1,
      keywords: [],
    },
  },
  {
    q: 'books about rare plants',
    expect: {
      collections: [],
      types: ['book'],
      keywords: ['rare', 'plants'],
    },
  },
  {
    q: 'books about poetry before 1950',
    expect: {
      types: ['book'],
      collections: [],
      yearMax: 1949,
      keywords: ['poetry'],
    },
  },
];

for (const c of cases) {
  const got = P.parseWithGrammar(c.q);
  for (const [k, v] of Object.entries(c.expect)) {
    assert.deepEqual(got[k], v, `Query "${c.q}" key "${k}" mismatch`);
  }
}

// 2. Malayalam historical orthography normalization
assert.equal(
  P.normalizeSearchText('സഭാപ്രാൎത്ഥനാപുസ്തകം'),
  P.normalizeSearchText('സഭാപ്രാർത്ഥനാപുസ്തകം')
);
assert.equal(
  P.normalizeSearchText('യേശുക്രിസ്തുവിൻ്റെ'),
  P.normalizeSearchText('യേശുക്രിസ്തുവിന്റെ')
);

// 3. Phonetic matching across native Malayalam and Romanized spelling variants
const padmaNative = P.buildPhoneticProfile('1933 - കോമളം - എസ്സ്. പത്മനാഭമേനോൻ');
const padmaSpaced = P.buildPhoneticProfile('1937 - History Of Kerala - K.P. Padmanabha Menon കെ.പി. പദ്മനാഭ മേനോൻ');
assert.equal(P.matchesPhoneticQuery('pathmanabha', padmaNative), true);
assert.equal(P.matchesPhoneticQuery('padmanabha', padmaNative), true);
assert.equal(P.matchesPhoneticQuery('പദ്മനാഭ', padmaNative), true);
assert.equal(P.matchesPhoneticQuery('pathmanabha menon', padmaNative), true);
assert.equal(P.matchesPhoneticQuery('പത്മനാഭമേനോൻ', padmaSpaced), true);

const chanduProfile = P.buildPhoneticProfile('1889 ഇന്ദുലെഖാ ഒ. ചന്തുമെനൊൻ');
assert.equal(P.matchesPhoneticQuery('indhulekha', chanduProfile), true);
assert.equal(P.matchesPhoneticQuery('ചന്ദുമേനോൻ', chanduProfile), true);
assert.equal(P.matchesPhoneticQuery('chanthu menon', chanduProfile), true);

const panickerProfile = P.buildPhoneticProfile('1947 - പ്രേമജാലം - പി. മാധവപ്പണിക്കർ');
assert.equal(P.matchesPhoneticQuery('panicker', panickerProfile), true);
assert.equal(P.matchesPhoneticQuery('panikkar', panickerProfile), true);

const sreeProfile = P.buildPhoneticProfile('1904 - സുന്ദൊപസുന്ദ യുദ്ധം - ശ്രീകണ്ഠേശ്വരം ജി. പത്മനാഭപിള്ള');
assert.equal(P.matchesPhoneticQuery('sreekandeswaram', sreeProfile), true);
assert.equal(P.matchesPhoneticQuery('sreekanteswaram', sreeProfile), true);

const vaikomProfile = P.buildPhoneticProfile('1950 - വനരോദനം - വൈക്കം കെ. രവിവർമ്മ');
assert.equal(P.matchesPhoneticQuery('vaikom', vaikomProfile), true);
assert.equal(P.matchesPhoneticQuery('vaikkam', vaikomProfile), true);

// Prevent cross-word boundary false positives ("താരഹാരം ഉള്ളൂർ" must NOT match "mooloor")
const ulloorProfile = P.buildPhoneticProfile('1925 - താരഹാരം - ഉള്ളൂർ എസ്. പരമേശ്വരയ്യർ');
assert.equal(P.matchesPhoneticQuery('mooloor', ulloorProfile), false);
assert.equal(P.matchesPhoneticQuery('ulloor', ulloorProfile), true);

// Geminate nasal digraphs (ങ്ങ, ഞ്ഞ), syllabic-r (കൃ), palatal nasal (ഞ്ച), ജ്ഞ, വാര്യർ
const geethaProfile = P.buildPhoneticProfile('1880 ക്രിസ്താത്മീയ ഗീതങ്ങൾ');
assert.equal(P.matchesPhoneticQuery('geethanga', geethaProfile), true);
assert.equal(P.matchesPhoneticQuery('geethangal', geethaProfile), true);
assert.equal(P.matchesPhoneticQuery('githangal', geethaProfile), true);

const thenguProfile = P.buildPhoneticProfile('1970 – തെങ്ങുകൃഷിക്കു് ഒരു കലണ്ടർ – കേരള ഫാം ഇൻഫർമേഷൻ ബ്യൂറോ');
assert.equal(P.matchesPhoneticQuery('thenguk', thenguProfile), true);
assert.equal(P.matchesPhoneticQuery('thengukrishi', thenguProfile), true);
assert.equal(P.matchesPhoneticQuery('thengukrushi', thenguProfile), true);
assert.equal(P.matchesPhoneticQuery('തെങ്ങുകൃ', thenguProfile), true);

const kunjiProfile = P.buildPhoneticProfile('കുഞ്ഞിക്കുട്ടൻ തമ്പുരാൻ');
assert.equal(P.matchesPhoneticQuery('kunjikkuttan', kunjiProfile), true);
assert.equal(P.matchesPhoneticQuery('kunhikkuttan', kunjiProfile), true);

const panchaProfile = P.buildPhoneticProfile('1887 - പഞ്ചതന്ത്രം');
assert.equal(P.matchesPhoneticQuery('panchathanthram', panchaProfile), true);
assert.equal(P.matchesPhoneticQuery('panjathanthram', panchaProfile), true);

const jnanaProfile = P.buildPhoneticProfile('ജ്ഞാനപീഠം');
assert.equal(P.matchesPhoneticQuery('jnanapitham', jnanaProfile), true);
assert.equal(P.matchesPhoneticQuery('gnanapeedam', jnanaProfile), true);

const unnayProfile = P.buildPhoneticProfile('ഉണ്ണായിവാര്യർ');
assert.equal(P.matchesPhoneticQuery('unnayi variyar', unnayProfile), true);

// 4. Series coalescing tests
const mep1 = P.extractSeriesInfo('1896 മലങ്കര ഇടവക പത്രിക പുസ്തകം 5 ലക്കം 1', 1);
const mep2 = P.extractSeriesInfo('1897 മലങ്കര ഇടവക പത്രിക പുസ്തകം 6 ലക്കം 2', 2);
assert.equal(mep1.key, mep2.key);
assert.equal(mep1.displayTitle, 'മലങ്കര ഇടവക പത്രിക');
assert.equal(mep1.issueLabel, 'പുസ്തകം 5 ലക്കം 1');

const karm1 = P.extractSeriesInfo('1905 - കൎമ്മെല കുസുമം - പുസ്തകം ൩ ലക്കം ൬', 3);
const karm2 = P.extractSeriesInfo('1920 - മാർച്ച് - കർമ്മെലകുസുമം മാസിക - പുസ്തകം 12', 4);
assert.equal(karm1.key, karm2.key);

// Must NOT clip compound words like "ആഴ്ചപ്പതിപ്പ്"
const weekly = P.extractSeriesInfo('1934 - മലയാളരാജ്യം ആഴ്ചപ്പതിപ്പ് - ലക്കം 12', 5);
assert.equal(weekly.displayTitle, 'മലയാളരാജ്യം ആഴ്ചപ്പതിപ്പ്');

// Multi-volume books with inline volume numbers coalesce cleanly
const hok2 = P.extractSeriesInfo('1929-History Of Kerala-Volume II - K.P. Padmanabha Menon', 6);
const hok4 = P.extractSeriesInfo('1937 - History Of Kerala - Volume IV - K.P. Padmanabha Menon', 7);
assert.equal(hok2.key, hok4.key);

// 5. Redundant leading year-prefix stripping
assert.equal(
  P.stripLeadingYearPrefix('1940 – ഭാഷാപോഷിണി ചിത്രമാസിക – പുസ്തകം 44 ലക്കം 9', 1940),
  'ഭാഷാപോഷിണി ചിത്രമാസിക – പുസ്തകം 44 ലക്കം 9'
);
assert.equal(P.stripLeadingYearPrefix('1940 ഏ.ആർ.പി. ബാലപാഠം', 1940), 'ഏ.ആർ.പി. ബാലപാഠം');
assert.equal(
  P.stripLeadingYearPrefix('1690 Hortus Malabaricus - Volume 10', 1690),
  'Hortus Malabaricus - Volume 10'
);
assert.equal(P.stripLeadingYearPrefix('1961 - 24 വടക്കൻ പാട്ടുകൾ', 1961), '24 വടക്കൻ പാട്ടുകൾ');
assert.equal(
  P.stripLeadingYearPrefix('1936 -11 ാം പീയൂസ് മാർപ്പാപ്പാ തിരുമനസ്സിലെ തിരുവെഴുത്ത്', 1936),
  '11 ാം പീയൂസ് മാർപ്പാപ്പാ തിരുമനസ്സിലെ തിരുവെഴുത്ത്'
);
assert.equal(
  P.stripLeadingYearPrefix('1937-06 - സഞ്ജയൻ – ജൂൺ – പുസ്തകം 02 ലക്കം 05', 1937),
  'സഞ്ജയൻ – ജൂൺ – പുസ്തകം 02 ലക്കം 05'
);
assert.equal(
  P.stripLeadingYearPrefix('1796-1804 Tellicherry Records Manuscript Vol. 1', 1796),
  '1796-1804 Tellicherry Records Manuscript Vol. 1'
);
assert.equal(
  P.stripLeadingYearPrefix('2000ാമാണ്ടോടെ എല്ലാവർക്കും ആരോഗ്യം', 1989),
  '2000ാമാണ്ടോടെ എല്ലാവർക്കും ആരോഗ്യം'
);
assert.equal(
  P.stripLeadingYearPrefix('1968 - 1951-ലെ നയ പ്രഖ്യാപനം', 1968),
  '1951-ലെ നയ പ്രഖ്യാപനം'
);
assert.equal(
  P.stripLeadingYearPrefix('1959_ഭരതനാട്യം_ബാലസരസ്വതി_ഡോ രാഘവൻ', 1959),
  'ഭരതനാട്യം_ബാലസരസ്വതി_ഡോ രാഘവൻ'
);
assert.equal(
  P.stripLeadingYearPrefix('1935 \u200C- ലക്ഷ്മീഭായി മാസിക 1110 ഇടവം', 1935),
  'ലക്ഷ്മീഭായി മാസിക 1110 ഇടവം'
);
assert.equal(P.stripLeadingYearPrefix('  __ -  മലയാളം നിഘണ്ടു', null), 'മലയാളം നിഘണ്ടു');
assert.equal(
  P.extractSeriesInfo('1935 \u200C- ലക്ഷ്മീഭായി മാസിക പുസ്തകം 31 ലക്കം 02', 16287).displayTitle,
  'ലക്ഷ്മീഭായി മാസിക'
);

// 6. Malayalam sort phrase & cross-script phonetic match highlighting
const mlSort = P.parseWithGrammar('1890s Malayalam periodicals കാലക്രമത്തിൽ');
assert.deepEqual(mlSort.types, ['periodical']);
assert.deepEqual(mlSort.languages, ['ml']);
assert.equal(mlSort.yearMin, 1890);
assert.equal(mlSort.yearMax, 1899);
assert.deepEqual(mlSort.keywords, []);

const hlMl = P.splitForHighlight('കോമളം - എസ്സ്. പത്മനാഭമേനോൻ', ['pathmanabha']);
assert.equal(
  hlMl.filter((s) => s.match).map((s) => s.text).join(' '),
  'പത്മനാഭമേനോൻ'
);
const hlEn = P.splitForHighlight('History Of Kerala - K.P. Padmanabha Menon', ['പത്മനാഭമേനോൻ']);
assert.equal(
  hlEn.filter((s) => s.match).map((s) => s.text).join(' '),
  'Padmanabha Menon'
);
assert.equal(
  hlMl.map((s) => s.text).join(''),
  'കോമളം - എസ്സ്. പത്മനാഭമേനോൻ'
);
// Single-word >=7-char queries must NOT spill highlights onto the following word
assert.equal(
  P.splitForHighlight('മനോരമ - എ.ഡി. ഹരിശർമ്മ', ['manorama'])
    .filter((s) => s.match)
    .map((s) => s.text)
    .join(' '),
  'മനോരമ'
);
assert.equal(
  P.splitForHighlight('മലയാള മനോരമ വാർഷികപ്പതിപ്പ്', ['manorama'])
    .filter((s) => s.match)
    .map((s) => s.text)
    .join(' '),
  'മനോരമ'
);
assert.equal(
  P.splitForHighlight('Mathrubhoomi Azhchapathipp', ['മാതൃഭൂമി'])
    .filter((s) => s.match)
    .map((s) => s.text)
    .join(' '),
  'Mathrubhoomi'
);

// 7. Page/PDF annotation (shapes + Unicode text) & viewport permalink codec
const sampleAnn = [
  { page: 3, type: 'b', x1: 220.4, y1: 410.2, x2: 560.6, y2: 495, color: 'r' },
  { page: 3, type: 'a', x1: 680, y1: 580, x2: 565, y2: 460, color: 't' },
  { page: 18, type: 'u', x1: 120, y1: 310, x2: 480, y2: 310, color: 's' },
  { page: 18, type: 't', x1: 410, y1: 520, color: 'k', text: 'Stacked ൻ്റ conjunct (1902)' },
];
const encodedAnn = P.serializeAnnotations(sampleAnn);
assert.equal(new URLSearchParams({ ann: encodedAnn }).toString(), `ann=${encodedAnn}`);
assert.deepEqual(P.parseAnnotations(encodedAnn), [
  { page: 3, type: 'b', x1: 220, y1: 410, x2: 561, y2: 495, color: 'r' },
  { page: 3, type: 'a', x1: 680, y1: 580, x2: 565, y2: 460, color: 't' },
  { page: 18, type: 'u', x1: 120, y1: 310, x2: 480, y2: 310, color: 's' },
  { page: 18, type: 't', x1: 410, y1: 520, color: 'k', text: 'Stacked ൻ്റ conjunct (1902)' },
]);
// Malformed, empty-text, out-of-range, and tiny degenerate marks are sanitized safely
assert.deepEqual(
  P.parseAnnotations('bad_1-b.50.50.52.51.r_2:a.10.20.1500.900.k~9-x.10.10.90.90.r_4-t.10.10.r.***'),
  [{ page: 2, type: 'a', x1: 10, y1: 20, x2: 1000, y2: 900, color: 'k' }]
);
// Viewport center serialization & sanitization
assert.equal(P.serializeViewportParam({ vx: 620.4, vy: 715.6 }), '620.716');
assert.deepEqual(P.parseViewportParam('620.716'), { vx: 620, vy: 716 });
assert.equal(P.parseViewportParam('invalid'), null);

// 8. Bit-packed ultra-short document permalink codec (?p=<token>)
const compactSimple = P.encodeDocPermalink({ itemId: 833, mode: 'iiif', page: 1, zoomPct: 100 });
assert.ok(compactSimple.length <= 4, `Expected <=4 chars for item 833 p.1, got ${compactSimple.length}: ${compactSimple}`);
assert.equal(new URLSearchParams({ p: compactSimple }).toString(), `p=${compactSimple}`);
assert.deepEqual(P.decodeDocPermalink(compactSimple), {
  itemId: 833,
  viewMode: 'iiif',
  page: 1,
  zoom: 100,
  viewport: null,
  fullscreen: false,
  annotations: [],
});

const compactRich = P.encodeDocPermalink({
  itemId: 15869,
  mode: 'iiif',
  page: 18,
  zoomPct: 1200,
  viewport: { vx: 480, vy: 520 },
  fullscreen: true,
  annotations: [
    { page: 18, type: 'b', x1: 440, y1: 480, x2: 520, y2: 540, color: 'r' },
    { page: 18, type: 'u', x1: 120, y1: 310, x2: 480, y2: 310, color: 's' },
    { page: 18, type: 'a', x1: 680, y1: 580, x2: 565, y2: 460, color: 't' },
    { page: 18, type: 't', x1: 410, y1: 520, color: 'k', text: 'Stacked ൻ്റ conjunct (1902)' },
    { page: 3, type: 't', x1: 100, y1: 200, color: 'r', text: 'ഇവിടെ ൻ്റ കൂട്ടക്ഷരം' },
  ],
});
assert.equal(new URLSearchParams({ p: compactRich }).toString(), `p=${compactRich}`);
assert.deepEqual(P.decodeDocPermalink(compactRich), {
  itemId: 15869,
  viewMode: 'iiif',
  page: 18,
  zoom: 1200,
  viewport: { vx: 480, vy: 520 },
  fullscreen: true,
  annotations: [
    { page: 18, type: 'b', x1: 440, y1: 480, x2: 520, y2: 540, color: 'r' },
    { page: 18, type: 'u', x1: 120, y1: 310, x2: 480, y2: 310, color: 's' },
    { page: 18, type: 'a', x1: 680, y1: 580, x2: 565, y2: 460, color: 't' },
    { page: 18, type: 't', x1: 410, y1: 520, color: 'k', text: 'Stacked ൻ്റ conjunct (1902)' },
    { page: 3, type: 't', x1: 100, y1: 200, color: 'r', text: 'ഇവിടെ ൻ്റ കൂട്ടക്ഷരം' },
  ],
});

// High beta ID (>1,000,000), PDF mode, large page number, & non-Malayalam UTF-8 fallback
const compactPdf = P.encodeDocPermalink({
  itemId: 1021825,
  mode: 'pdf',
  page: 493,
  zoomPct: 650,
  viewport: { vx: 215, vy: 890 },
  fullscreen: false,
  annotations: [{ page: 493, type: 't', x1: 50, y1: 90, color: 't', text: 'தமிழ் / देवनागरी ✓' }],
});
assert.deepEqual(P.decodeDocPermalink(compactPdf), {
  itemId: 1021825,
  viewMode: 'pdf',
  page: 493,
  zoom: 650,
  viewport: { vx: 215, vy: 890 },
  fullscreen: false,
  annotations: [{ page: 493, type: 't', x1: 50, y1: 90, color: 't', text: 'தமிழ் / देवनागरी ✓' }],
});

// Corrupted/truncated tokens reject cleanly without throwing
assert.equal(P.decodeDocPermalink(''), null);
assert.equal(P.decodeDocPermalink('!!!'), null);
assert.equal(P.decodeDocPermalink(compactRich.slice(0, 6)), null);
assert.equal(P.decodeDocPermalink(compactSimple + 'ZZZZ'), null);

// 9. OCR text layer helpers (Gpura Corpus book and page JSON)
const ocrBookIndex = P.indexOcrBookPages({
  pages: [
    { id: 'p001', canvas: 1, lines: 12 },
    { id: 'p002', canvas: 2, lines: 0 },
    { id: 'p006', lines: 30 }, // canvas number read from the page id
    { id: '', canvas: 9, lines: 4 }, // unusable: no page id
  ],
});
assert.deepEqual(ocrBookIndex.textCanvases, [1, 6]);
assert.deepEqual(ocrBookIndex.pagesByCanvas.get(6), { id: 'p006', lines: 30 });
assert.equal(ocrBookIndex.pagesByCanvas.has(9), false);
assert.deepEqual(P.indexOcrBookPages(null).textCanvases, []);

const ocrPage = P.normalizeOcrPage({
  width: 1751,
  height: 2643,
  unplaced: 2,
  regions: [
    {
      type: 'heading',
      production: 'printed',
      lines: [{ id: 'l1', bbox: [651, 935, 338, 65], text: 'ബാല്യകാലം', src: 'sarvam' }],
    },
    {
      type: 'paragraph',
      production: 'handwritten',
      lines: [
        { id: 'l2', bbox: [66, 1179, 1501, 73], text: ' പിങ്കൺഷയാർ ', src: 'tesseract' },
        { id: 'l3', bbox: [0, 0, 0, 10], text: 'ന്യ', src: 'sarvam', unclear: true },
        { id: 'l4', bbox: [70, 1300, 900, 60], text: '   ', src: 'sarvam' },
      ],
    },
    { type: 'damage', lines: [] },
  ],
});
assert.equal(ocrPage.regions.length, 2); // the empty `damage` region is dropped
assert.equal(ocrPage.lines.length, 3); // the whitespace-only line is dropped
assert.equal(ocrPage.lines[1].text, 'പിങ്കൺഷയാർ');
assert.equal(ocrPage.lines[1].uncertain, true); // Tesseract-only reading
assert.equal(ocrPage.lines[2].bbox, null); // zero-width box rejected
assert.equal(ocrPage.lines[2].uncertain, true); // marked `unclear` by the corpus
assert.equal(ocrPage.uncertainCount, 2);
assert.deepEqual(ocrPage.sourceCounts, { sarvam: 2, tesseract: 1 });
assert.equal(ocrPage.regions[1].handwritten, true);
assert.equal(ocrPage.unplaced, 2);
assert.equal(P.findOcrLineAt(ocrPage, 700, 960).id, 'l1');
assert.equal(P.findOcrLineAt(ocrPage, 10, 10), null);
// Overlapping boxes: the smaller (more specific) line wins
const ocrOverlap = P.normalizeOcrPage({
  width: 1000,
  height: 1000,
  regions: [
    {
      type: 'paragraph',
      lines: [
        { id: 'wide', bbox: [0, 100, 1000, 80], text: 'ഒരു നീണ്ട വരി', src: 'gpura' },
        { id: 'dropcap', bbox: [10, 90, 60, 120], text: 'ക', src: 'gpura' },
      ],
    },
  ],
});
assert.equal(P.findOcrLineAt(ocrOverlap, 30, 150).id, 'dropcap');
assert.equal(P.findOcrLineAt(ocrOverlap, 500, 150).id, 'wide');

// OCR typography estimation scales proportionally with rendered scan size and clamps safely
const ocrNewtonSample = P.normalizeOcrPage({
  width: 1751,
  height: 2643,
  regions: [
    { type: 'heading', lines: [{ id: 'h1', bbox: [70, 411, 1464, 140], text: 'സർ ഐസക് ന്യൂട്ടൻ' }] },
    {
      type: 'paragraph',
      lines: [
        { id: 'b1', bbox: [224, 1089, 1345, 80], text: 'ഇംഗ്ലണ്ടുരാജ്യത്തിന്റെ' },
        { id: 'b2', bbox: [66, 1184, 1501, 80], text: 'പിങ്കൺഷയാർ എന്നൊരു' },
        { id: 'b3', bbox: [86, 1279, 1481, 80], text: 'നിന്നും എഡിൻബറോവിലേക്കുള്ള' },
      ],
    },
  ],
});
const typoCompact = P.estimateOcrTypography(ocrNewtonSample, 440, 664);
const typoExpanded = P.estimateOcrTypography(ocrNewtonSample, 680, 1026);
const typoZoomed = P.estimateOcrTypography(ocrNewtonSample, 2000, 3019);
const typoTiny = P.estimateOcrTypography(ocrNewtonSample, 120, 181);
assert.equal(typoCompact.fontSize, 13);
assert.ok(typoCompact.lineHeight >= 1.75 && typoCompact.lineHeight <= 1.9, `expected ~1.84 lineHeight, got ${typoCompact.lineHeight}`);
assert.ok(typoExpanded.fontSize > typoCompact.fontSize + 5, `expanded font (${typoExpanded.fontSize}) should scale up from compact (${typoCompact.fontSize})`);
assert.equal(typoZoomed.fontSize, 34); // capped for legibility at high zoom
assert.equal(typoTiny.fontSize, 11); // floored for legibility on tiny scans
assert.deepEqual(P.estimateOcrTypography(null, 440, 664), { fontSize: 14.5, lineHeight: 1.7 });

// 10. OCR text annotations, cross-pane arrows, selected line & char selection permalinks + Unicode inspector
const mixedAnns = [
  { page: 32, type: 'b', x1: 180, y1: 310, x2: 410, y2: 390, color: 'r' },
  { page: 32, type: 'b', x1: 120, y1: 220, x2: 520, y2: 295, color: 't', target: 'ocr' },
  { page: 32, type: 'u', x1: 90, y1: 420, x2: 640, y2: 420, color: 's', target: 'ocr' },
  { page: 32, type: 'a', x1: 710, y1: 480, x2: 510, y2: 410, color: 'k', target: 'ocr' },
  { page: 32, type: 'a', x1: 260, y1: 465, x2: 180, y2: 470, color: 'r', target: 'scan', target2: 'ocr' },
  { page: 32, type: 'a', x1: 210, y1: 500, x2: 310, y2: 495, color: 't', target: 'ocr', target2: 'scan' },
  { page: 32, type: 't', x1: 250, y1: 540, color: 'r', text: 'പതിപ്പിക്കാൻ', target: 'ocr' },
];
const annStr = P.serializeAnnotations(mixedAnns);
assert.ok(annStr.includes('32-ob.') && annStr.includes('32-soa.') && annStr.includes('32-osa.'), `Expected OCR & cross-pane prefixes in ann string: ${annStr}`);
assert.deepEqual(P.parseAnnotations(annStr), mixedAnns);

const compactMixed = P.encodeDocPermalink({
  itemId: 38871,
  mode: 'iiif',
  page: 32,
  zoomPct: 125,
  viewport: { vx: 500, vy: 460 },
  fullscreen: false,
  ocrLineIdx: 6,
  ocrSel: { lineIdx: 6, start: 8, end: 12 },
  annotations: mixedAnns,
});
assert.ok(compactMixed.startsWith('..'), `v3 OCR permalink should use leading double dot: ${compactMixed}`);
assert.equal(new URLSearchParams({ p: compactMixed }).toString(), `p=${compactMixed}`);
assert.deepEqual(P.decodeDocPermalink(compactMixed), {
  itemId: 38871,
  viewMode: 'iiif',
  page: 32,
  zoom: 125,
  viewport: { vx: 500, vy: 460 },
  fullscreen: false,
  ocrLineIdx: 6,
  ocrSel: { lineIdx: 6, start: 8, end: 12 },
  annotations: mixedAnns,
});
// Permalink with ONLY selected line & short selection (0 drawn marks) also round-trips cleanly
const compactSelOnly = P.encodeDocPermalink({
  itemId: 38871,
  mode: 'iiif',
  page: 32,
  ocrLineIdx: 6,
  ocrSel: { lineIdx: 6, start: 8, end: 12 },
  annotations: [],
});
assert.deepEqual(P.decodeDocPermalink(compactSelOnly), {
  itemId: 38871,
  viewMode: 'iiif',
  page: 32,
  zoom: 100,
  viewport: null,
  fullscreen: false,
  ocrLineIdx: 6,
  ocrSel: { lineIdx: 6, start: 8, end: 12 },
  annotations: [],
});
// v2 single-dot & v3 double-dot permalink backward compatibility (previously deployed)
const decodedV2 = P.decodeDocPermalink('.zgEvrPL6NeMKGtyhSgRl00Zcpm');
assert.ok(decodedV2 && decodedV2.itemId === 38871 && decodedV2.page === 32 && decodedV2.annotations.length === 2, 'v2 single-dot permalink must stay backward compatible');
const decodedV3 = P.decodeDocPermalink('..jwCX1no-EBjDRdTB7UeqkK3syuI');
assert.ok(decodedV3 && decodedV3.itemId === 38871 && decodedV3.page === 32 && decodedV3.ocrLineIdx >= 0 && decodedV3.ocrSel && decodedV3.annotations.length === 2, 'v3 double-dot permalink must stay backward compatible');
// v4 triple-dot permalink: ALL 4 annotation types (Box, Underline, Arrow, Text) spanning Scan <-> OCR,
// Unicode char cards, and 2D curved arrows/underlines (c, ct in -250..250)
const allCrossAnns = [
  { page: 32, type: 'b', x1: 120, y1: 420, x2: 780, y2: 490, color: 'r', target: 'scan', target2: 'ocr' },
  { page: 32, type: 'u', x1: 150, y1: 505, x2: 720, y2: 505, color: 's', c: -42, ct: 35, target: 'scan', target2: 'ocr' },
  { page: 32, type: 'a', x1: 260, y1: 550, x2: 200, y2: 550, color: 't', c: 88, ct: -60, target: 'ocr', target2: 'scan' },
  { page: 32, type: 'a', x1: 100, y1: 200, x2: 400, y2: 320, color: 'r', c: -125 },
  { page: 32, type: 't', x1: 860, y1: 460, color: 'k', text: 'ൻെറ → ന്റെ', target: 'scan', target2: 'ocr' },
  { page: 32, type: 't', x1: 220, y1: 440, color: 'r', text: 'ൻെറ', chars: true },
];
const allCrossAnnStr = P.serializeAnnotations(allCrossAnns);
assert.ok(
  allCrossAnnStr.includes('32-sob.') &&
    allCrossAnnStr.includes('32-sou.') &&
    allCrossAnnStr.includes('.s.c-42.35') &&
    allCrossAnnStr.includes('32-osa.') &&
    allCrossAnnStr.includes('.t.c88.-60') &&
    allCrossAnnStr.includes('.r.c-125') &&
    allCrossAnnStr.includes('32-sot.') &&
    allCrossAnnStr.includes('32-ct.'),
  `Expected so/os/ct prefixes and 2D curve suffixes for all mark types: ${allCrossAnnStr}`
);
assert.equal(new URLSearchParams({ ann: allCrossAnnStr }).toString(), `ann=${allCrossAnnStr}`);
assert.deepEqual(P.parseAnnotations(allCrossAnnStr), allCrossAnns);
// Legacy 1D-curved v4 permalink backward compatibility (from commit 4839be1)
const decodedLegacy1dV4 = P.decodeDocPermalink('...zwCX1nl9Eojhwi-QWgvvGsYaUp6PabY0');
assert.ok(
  decodedLegacy1dV4 &&
    decodedLegacy1dV4.itemId === 38871 &&
    decodedLegacy1dV4.annotations.some((a) => a.type === 'a' && a.c !== 0),
  'Legacy 1D-curved v4 permalink must remain backward compatible'
);
// Scan-only curved arrow encodes cleanly into v4 ?p=... and clamps out-of-range curve values
const curvedScanOnly = P.encodeDocPermalink({
  itemId: 38871,
  mode: 'iiif',
  page: 32,
  annotations: [
    { page: 32, type: 'a', x1: 200, y1: 300, x2: 600, y2: 420, color: 'r', c: 999 },
    { page: 32, type: 'u', x1: 150, y1: 500, x2: 550, y2: 500, color: 's', c: 0 },
  ],
});
assert.ok(curvedScanOnly.startsWith('...'), `Curved arrow permalink should use v4 triple-dot: ${curvedScanOnly}`);
assert.deepEqual(P.decodeDocPermalink(curvedScanOnly).annotations, [
  { page: 32, type: 'a', x1: 200, y1: 300, x2: 600, y2: 420, color: 'r', c: 250 },
  { page: 32, type: 'u', x1: 150, y1: 500, x2: 550, y2: 500, color: 's' },
]);
// Scan-only Unicode char-card stays ultra-short v1 (uses codec=3 in 2-bit text codec slot)
const scanCharOnly = P.encodeDocPermalink({
  itemId: 38871,
  mode: 'iiif',
  page: 32,
  annotations: [{ page: 32, type: 't', x1: 220, y1: 440, color: 'r', text: 'ൻെറ', chars: true }],
});
assert.ok(!scanCharOnly.startsWith('.'), `Scan-only char-card permalink stays v1: ${scanCharOnly}`);
assert.deepEqual(P.decodeDocPermalink(scanCharOnly).annotations, [
  { page: 32, type: 't', x1: 220, y1: 440, color: 'r', text: 'ൻെറ', chars: true },
]);
const compactAllCross = P.encodeDocPermalink({
  itemId: 38871,
  mode: 'iiif',
  page: 32,
  ocrLineIdx: 6,
  ocrSel: { lineIdx: 6, start: 8, end: 12 },
  annotations: allCrossAnns,
});
assert.ok(compactAllCross.startsWith('...'), `v4 all-cross-pane permalink should use leading triple dot: ${compactAllCross}`);
assert.equal(new URLSearchParams({ p: compactAllCross }).toString(), `p=${compactAllCross}`);
assert.deepEqual(P.decodeDocPermalink(compactAllCross), {
  itemId: 38871,
  viewMode: 'iiif',
  page: 32,
  zoom: 100,
  viewport: null,
  fullscreen: false,
  ocrLineIdx: 6,
  ocrSel: { lineIdx: 6, start: 8, end: 12 },
  annotations: allCrossAnns,
});
// Scan-only permalinks stay v1 (no leading dot) and remain 100% backward-compatible
assert.ok(!compactRich.startsWith('.'), 'scan-only permalink should remain v1');

const mlChars = P.describeUnicodeChars('ൻ്റെ\u200D');
assert.deepEqual(
  mlChars.map((c) => `${c.hex}:${c.name}:${c.isCombining ? 'M' : c.isFormat ? 'F' : 'B'}`),
  ['0D7B:CHILLU N:B', '0D4D:VIRAMA:M', '0D31:RRA:B', '0D46:SIGN E:M', '200D:ZWJ:F']
);
assert.equal(mlChars[1].display, '\u25CC\u0D4D');
assert.equal(mlChars[4].display, '');
assert.equal(mlChars[4].badge, 'ZWJ');
const devChars = P.describeUnicodeChars('नमस्ते');
assert.equal(devChars[0].name, 'NA');
assert.equal(devChars[devChars.length - 1].name, 'SIGN E');
const tamChars = P.describeUnicodeChars('தமிழ்');
assert.equal(tamChars[0].name, 'TA');
assert.equal(tamChars[tamChars.length - 1].name, 'VIRAMA');

// 11. Whole-document OCR TEI parser, page search & cross-line highlight matcher
const sampleTei = `<?xml version="1.0" encoding="UTF-8"?>
<TEI xmlns="http://www.tei-c.org/ns/1.0">
  <teiHeader><fileDesc><titleStmt><title>HEADER_SHOULD_NOT_MATCH</title></titleStmt></fileDesc></teiHeader>
  <text><body>
    <pb n="7" facs="#p007"/>
    <note type="unplaced" resp="#pipeline">UNPLACED_NOTE_IGNORE</note>
    <p><lb facs="#p007_r01_l001"/><choice><orig>പാർലമെൻറുമമ്പർ</orig><reg>പാർലമെന്റുമമ്പർ</reg></choice> &amp; Cambridge</p>
    <figure><figDesc>FIGDESC_IGNORE</figDesc></figure>
    <pb n="22" facs="#p032"/>
    <p><lb facs="#p032_r02_l001"/>ന്യൂട്ടൻ തന്റെ കോളേജ് വിദ്യാഭ്യാസത്തിന്റെ
    <lb facs="#p032_r02_l002"/>അവസാനഘട്ടത്തിലെത്തിയിരുന്നു അപ്പോഴം. തന്റെ<lb facs="#p032_r02_l003" break="no"/>പരിശോധനയിൽ ന്യൂട്ടന് 'യൂക്ലിഡി'ൽ ഉള്ള പരി<lb facs="#p032_r02_l004" break="no"/>ജ്ഞാനം അപൂണ്ണമെന്നു കണ്ടു.</p>
  </body></text>
</TEI>`;
const parsedTeiPages = P.parseOcrTeiPages(sampleTei);
assert.equal(parsedTeiPages.length, 2);
assert.equal(parsedTeiPages[0].canvas, 7);
assert.equal(parsedTeiPages[1].canvas, 32);
// Header, unplaced note, figDesc, and <reg> are excluded; <orig> and &amp; decoded verbatim
assert.equal(P.searchOcrBookPages(parsedTeiPages, 'HEADER_SHOULD_NOT_MATCH').matches.length, 0);
assert.equal(P.searchOcrBookPages(parsedTeiPages, 'UNPLACED_NOTE_IGNORE').matches.length, 0);
assert.equal(P.searchOcrBookPages(parsedTeiPages, 'FIGDESC_IGNORE').matches.length, 0);
assert.equal(P.searchOcrBookPages(parsedTeiPages, 'പാർലമെൻറുമമ്പർ').matches.length, 1);
assert.equal(P.searchOcrBookPages(parsedTeiPages, 'പാർലമെന്റുമമ്പർ').matches.length, 0);
assert.equal(P.searchOcrBookPages(parsedTeiPages, '& cambridge').matches[0].canvas, 7);
// Hyphen-less <lb break="no"/> word wrap joins seamlessly (`പരി` + `ജ്ഞാനം` -> `പരിജ്ഞാനം`)
const wrappedSearch = P.searchOcrBookPages(parsedTeiPages, 'പരിജ്ഞാനം');
assert.equal(wrappedSearch.matches.length, 1);
assert.equal(wrappedSearch.matches[0].canvas, 32);
assert.equal(wrappedSearch.totalHits, 1);
// Multiple occurrences on a single page counted accurately
const newtonSearch = P.searchOcrBookPages(parsedTeiPages, 'ന്യൂട്ട');
assert.equal(newtonSearch.matches[0].hits, 2);
assert.equal(newtonSearch.totalHits, 2);
// Cross-line highlight ranges span both lines for wrapped words
const wrapRanges = P.findOcrLineMatchRanges(
  [
    { id: 'l3', text: "പരിശോധനയിൽ ന്യൂട്ടന് 'യൂക്ലിഡി'ൽ ഉള്ള പരി" },
    { id: 'l4', text: 'ജ്ഞാനം അപൂണ്ണമെന്നു കണ്ടു.' },
  ],
  'പരിജ്ഞാനം'
);
assert.equal(wrapRanges.hitCount, 1);
assert.equal(wrapRanges.firstLineId, 'l3');
assert.deepEqual(wrapRanges.byLineId.get('l3'), [[38, 41]]);
assert.equal("പരിശോധനയിൽ ന്യൂട്ടന് 'യൂക്ലിഡി'ൽ ഉള്ള പരി".slice(38, 41), 'പരി');
assert.deepEqual(wrapRanges.byLineId.get('l4'), [[0, 6]]);
assert.equal('ജ്ഞാനം അപൂണ്ണമെന്നു കണ്ടു.'.slice(0, 6), 'ജ്ഞാനം');
// Fallback builder from JSON pages produces matching searchable records
const fallbackPages = P.buildOcrSearchPagesFromJson([
  { pageId: 'p011', canvas: 11, pageData: { lines: [{ id: 'a', text: 'ബാല്യകാലം ന്യൂട്ടൻ' }] } },
]);
assert.equal(P.searchOcrBookPages(fallbackPages, 'ബാല്യകാലം').matches[0].canvas, 11);

// 12. Non-destructive Top Series filter fields exist on emptyFilter()
const blankF = P.emptyFilter();
assert.equal(blankF.seriesKey, '');
assert.equal(blankF.seriesLabel, '');

// 13. Intelligent background page prefetch planner
{
  // Forward momentum prioritizes +1, +2, -1, +3, +4, -2
  const fwd = P.computePrefetchPlan({ activeIdx: 5, totalPages: 50, direction: 1 });
  assert.deepEqual(fwd.indices, [6, 7, 4, 8, 9, 3]);
  assert.equal(fwd.maxConcurrency, 2);

  // Backward momentum prioritizes -1, -2, +1, -3, -4, +2
  const bwd = P.computePrefetchPlan({ activeIdx: 10, totalPages: 50, direction: -1 });
  assert.deepEqual(bwd.indices, [9, 8, 11, 7, 6, 12]);
  assert.equal(bwd.maxConcurrency, 2);

  // Boundary clamping at page 0 and last page (no negatives, no out-of-range, no duplicates)
  const first = P.computePrefetchPlan({ activeIdx: 0, totalPages: 5, direction: 1 });
  assert.deepEqual(first.indices, [1, 2, 3, 4]);
  const last = P.computePrefetchPlan({ activeIdx: 4, totalPages: 5, direction: 1 });
  assert.deepEqual(last.indices, [3, 2]);

  // Active OCR search matches jump to top of prefetch priority queue
  const searchFwd = P.computePrefetchPlan({
    activeIdx: 10,
    totalPages: 100,
    direction: 1,
    searchMatchIndices: [3, 10, 27, 64],
  });
  assert.deepEqual(searchFwd.indices.slice(0, 4), [27, 3, 11, 12]);

  // Save-Data disables background prefetching; 2g throttles to 1 page ahead at concurrency 1
  const saved = P.computePrefetchPlan({ activeIdx: 5, totalPages: 50, saveData: true });
  assert.deepEqual(saved.indices, []);
  assert.equal(saved.maxConcurrency, 0);
  const slow = P.computePrefetchPlan({ activeIdx: 5, totalPages: 50, effectiveType: '2g' });
  assert.deepEqual(slow.indices, [6]);
  assert.equal(slow.maxConcurrency, 1);

  // Partial-OCR neighbors included when budget remains
  const partialOcr = P.computePrefetchPlan({
    activeIdx: 2,
    totalPages: 40,
    direction: 1,
    maxPages: 7,
    ocrNeighborIndices: [15],
  });
  assert.ok(partialOcr.indices.includes(15));
}

// 13. Parenthesized inline Malayalam & English volume markers + balanced subtitle parens
{
  const b1 = P.extractSeriesInfo('ബൈബിൾ/ക്രിസ്തുമത സംബന്ധമായ കൈയെഴുത്ത് പ്രതി (വാല്യം 1) - ഹെർമൻ ഗുണ്ടർട്ട്', '213');
  const b2 = P.extractSeriesInfo('ബൈബിൾ/ക്രിസ്തുമത സംബന്ധമായ കൈയെഴുത്ത് പ്രതി (വാല്യം 2) - ഹെർമൻ ഗുണ്ടർട്ട്', '214');
  assert.equal(b1.key, b2.key);
  assert.equal(b1.displayTitle, 'ബൈബിൾ/ക്രിസ്തുമത സംബന്ധമായ കൈയെഴുത്ത് പ്രതി - ഹെർമൻ ഗുണ്ടർട്ട്');
  assert.equal(b1.issueLabel, 'വാല്യം 1');
  assert.equal(b2.issueLabel, 'വാല്യം 2');

  const p1 = P.extractSeriesInfo('പഴഞ്ചൊല്ലുകൾ കൈയെഴുത്ത് (വാല്യം 1) - ഹെർമൻ ഗുണ്ടർട്ട്', '216');
  const p2 = P.extractSeriesInfo('പഴഞ്ചൊല്ലുകൾ കൈയെഴുത്ത് (വാല്യം 2) - ഹെർമൻ ഗുണ്ടർട്ട്', '217');
  assert.equal(p1.key, p2.key);
  assert.equal(p1.displayTitle, 'പഴഞ്ചൊല്ലുകൾ കൈയെഴുത്ത് - ഹെർമൻ ഗുണ്ടർട്ട്');
  assert.equal(p1.issueLabel, 'വാല്യം 1');

  const ord = P.extractSeriesInfo('പ്രകൃതി പാഠപ്രവേശിക (രണ്ടാം ഭാഗം)', '953');
  assert.equal(ord.displayTitle, 'പ്രകൃതി പാഠപ്രവേശിക');

  const balanced = P.extractSeriesInfo('കേരള നാടകം (ഗുണ്ടർട്ടിൻ്റെ നോട്ടുപുസ്തകം)', '139');
  assert.equal(balanced.displayTitle, 'കേരള നാടകം (ഗുണ്ടർട്ടിൻ്റെ നോട്ടുപുസ്തകം)');

  // Bare trailing year "(1874)" must never replace the document title as issueLabel
  const kera = P.extractSeriesInfo('കേരളോല്പത്തി (1874)', 'ws:CiXIV125.pdf');
  assert.equal(kera.displayTitle, 'കേരളോല്പത്തി');
  assert.equal(kera.issueLabel, 'കേരളോല്പത്തി');

  // Same-edition multi-archive copy linking & coalescing
  const mockItems = [
    { id: '411', source: 'gpura', title: 'കേരളോല്പത്തി', year: 1874, pageCount: 120 },
    { id: 'ws:CiXIV125.pdf', source: 'ws', title: 'കേരളോല്പത്തി (1874)', year: 1874, pageCount: 121 },
    { id: '373', source: 'gpura', title: 'സത്യവേദകഥകൾ ഭാഗം 1', year: 1869, pageCount: 170 },
    { id: 'ws:CiXIV128-1.pdf', source: 'ws', title: 'സത്യവേദകഥകൾ ഒന്നാം ഖണ്ഡം', year: 1869, pageCount: 171 },
    { id: 'ws:CiXIV128-2.pdf', source: 'ws', title: 'സത്യവേദകഥകൾ രണ്ടാം ഖണ്ഡം', year: 1869, pageCount: 141 },
    { id: '15039', source: 'gpura', title: 'Travancore Archeological Series Vol. III-Part. I- K.V. Subrahmanya Aiyar', year: 1921, pageCount: 230 },
    { id: 'ia:in.ernet.dli.2015.325385', source: 'ia', title: 'Travancore Archaeological Series', year: 1921, pageCount: null },
  ].map((it) => ({ ...it, seriesInfo: P.extractSeriesInfo(it.title, it.id) }));

  P.linkEditionCopies(mockItems);
  // 1874 Keralolpathi merges cleanly (gpura first, ws second)
  assert.equal(mockItems[0].editionCopies.length, 2);
  assert.equal(mockItems[0].editionCopies[0].id, '411');
  assert.equal(mockItems[0].editionCopies[1].id, 'ws:CiXIV125.pdf');
  assert.equal(mockItems[1].editionCopies, mockItems[0].editionCopies);
  // 1869 Sathyavedakathakal Part 1 merges, while Part 2 stays separate!
  assert.equal(mockItems[2].editionCopies.length, 2);
  assert.equal(mockItems[4].editionCopies, null);
  // 1921 TAS Vol III (230 pp) and unnumbered IA item (null pp) stay separate!
  assert.equal(mockItems[5].editionCopies, null);
  assert.equal(mockItems[6].editionCopies, null);
  // Coalescing collapses unfiltered list from 7 -> 5 while preserving filtered ws view
  assert.equal(P.coalesceEditionCopies(mockItems).length, 5);
  assert.deepEqual(
    P.coalesceEditionCopies(mockItems.filter((x) => x.source === 'ws')).map((x) => x.id),
    ['ws:CiXIV125.pdf', 'ws:CiXIV128-1.pdf', 'ws:CiXIV128-2.pdf']
  );
}

// removeKeywordFromQuery: keeps input text synced when dismissing Match chips
{
  assert.equal(P.removeKeywordFromQuery('Royal Asiatic Society', 'Asiatic'), 'Royal Society');
  assert.equal(P.removeKeywordFromQuery('Royal Society', 'Society'), 'Royal');
  assert.equal(P.removeKeywordFromQuery('Royal', 'Royal'), '');
  assert.equal(
    P.removeKeywordFromQuery('before 1900 Royal Asiatic Society', 'Asiatic'),
    'before 1900 Royal Society'
  );
  assert.equal(P.removeKeywordFromQuery('ഹെർമൻ ഗുണ്ടർട്ട്', 'ഗുണ്ടർട്ട്'), 'ഹെർമൻ');
  assert.equal(P.removeKeywordFromQuery('"Royal Asiatic Society"', 'Asiatic'), '"Royal Society"');
  assert.equal(P.removeKeywordFromQuery('"Royal"', 'Royal'), '');
  // Must not corrupt longer words sharing a prefix
  assert.equal(P.removeKeywordFromQuery('Royalty Royal', 'Royal'), 'Royalty');
}

// computePinchWheelZoom: smooth trackpad pinch + discrete wheel + zero-delta no-op
{
  const z0 = P.computePinchWheelZoom(100, 100, 0, 0);
  assert.equal(z0.changed, false);
  assert.equal(z0.nextPct, 100);

  // Fractional trackpad pinch in accumulates smoothly without jumping 16% on tiny jitter
  let zf = 100;
  let zp = 100;
  for (let i = 0; i < 4; i++) {
    const r = P.computePinchWheelZoom(zf, zp, -2.5, 0);
    zf = r.nextFloat;
    zp = r.nextPct;
  }
  assert.equal(zp, 115);

  // Trackpad pinch out shrinks smoothly
  const zOut = P.computePinchWheelZoom(575, 575, 10, 0);
  assert.equal(zOut.changed, true);
  assert.ok(zOut.nextPct < 575 && zOut.nextPct >= 500, `expected smooth pinch out, got ${zOut.nextPct}`);

  // Coarse Ctrl+mouse wheel notch steps cleanly via 1.16x factor
  const wIn = P.computePinchWheelZoom(100, 100, -100, 0);
  assert.equal(wIn.nextPct, 115);
  const wOut = P.computePinchWheelZoom(575, 575, 100, 0);
  assert.equal(wOut.nextPct, 500);

  // Clamps cleanly to [50, 2000]
  assert.equal(P.computePinchWheelZoom(50, 50, 100, 0).nextPct, 50);
  assert.equal(P.computePinchWheelZoom(2000, 2000, -100, 0).nextPct, 2000);
}

// cleanGarbledOcrLine & cleanGarbledOcrPage: bilingual 1786 dictionary, TAS Cyrillic salad, clean prose/Indic/Cyrillic
{
  const latCtx = P.analyzeOcrPageScripts(['Siege, royal liege', 'Sieve', 'To Sift', 'Siftings']);

  // Mixed English + garbled Tamil-as-ASCII lines keep English headwords and drop symbol soup
  assert.equal(P.cleanGarbledOcrLine('Sieve , if £?|jj CK> £$£>L_» *', latCtx).text, 'Sieve');
  assert.equal(
    P.cleanGarbledOcrLine('To Sift, if oo.oS uj LjQ- ft $ .40 Qj $ 05 (j?rr uj ^', latCtx).text,
    'To Sift'
  );
  assert.equal(P.cleanGarbledOcrLine('Siftings, ftOO 00 $&i_US-OK)U 5 *Tcwr*', latCtx).text, 'Siftings');
  assert.equal(
    P.cleanGarbledOcrLine("Siege, royal liege,' (TT S : Ttf d’JTLO .", latCtx).text,
    'Siege, royal liege'
  );
  assert.equal(P.cleanGarbledOcrLine('Sign , 145 SM_lunrcrvrLO •', latCtx).text, 'Sign');
  assert.equal(P.cleanGarbledOcrLine('Sigh,. 0 ^', latCtx).text, 'Sigh.');

  // Wholly unreadable garbled lines are dropped
  assert.equal(P.cleanGarbledOcrLine('ryrr uj &.£ 0 ®xi, tJ^v5ft■', latCtx).keep, false);
  assert.equal(P.cleanGarbledOcrLine('<w/, .^/rFrajeg^^^^croGs^j ovf ojrr', latCtx).keep, false);
  assert.equal(P.cleanGarbledOcrLine('osr .', latCtx).keep, false);
  assert.equal(P.cleanGarbledOcrLine('®ij*t r LJff^hfiDOJ .', latCtx).keep, false);
  assert.equal(
    P.cleanGarbledOcrLine('1. Gar gr em gris; Oswa rha m ura Bu ЭС ar ap [ux] Qaarar®', latCtx).keep,
    false
  );
  assert.equal(
    P.cleanGarbledOcrLine('ыў бет ber ri өл) ощ Lotg-& air шт (BGT 5 5 ao MENOS', latCtx).keep,
    false
  );

  // Clean English, ALL-CAPS headings, IAST diacritics, index number lists, and minor OCR typos are untouched
  assert.equal(
    P.cleanGarbledOcrLine('DUTCH LANGUAGE, FRENCH LANGUAGE.', latCtx).text,
    'DUTCH LANGUAGE, FRENCH LANGUAGE.'
  );
  assert.equal(
    P.cleanGarbledOcrLine('Tiruvalla or Tiruvallavā, vi., 31, 165.', latCtx).text,
    'Tiruvalla or Tiruvallavā, vi., 31, 165.'
  );
  assert.equal(
    P.cleanGarbledOcrLine('TiruttopdT§vara, te , 112 n.', latCtx).text,
    'TiruttopdT§vara, te , 112 n.'
  );
  assert.equal(P.cleanGarbledOcrLine('45, 46, 50, 52. . • •', latCtx).text, '45, 46, 50, 52.');
  assert.equal(P.cleanGarbledOcrLine("no, 114. '■", latCtx).text, 'no, 114.');

  // Genuine Malayalam, Tamil, Sanskrit, and Russian Cyrillic pages remain 100% intact
  const mlLines = [
    'സർ ഐസക് ന്യൂട്ടൻ',
    'ഭൂഗുരുത്വാകർഷണ നിയമം ആവിഷ്കരിച്ച മഹാനായ ശാസ്ത്രജ്ഞനാണ് ന്യൂട്ടൻ.',
  ];
  const mlPage = {
    width: 1000,
    height: 1400,
    regions: [{ type: 'paragraph', handwritten: false, lines: mlLines.map((t, i) => ({ id: `m${i}`, text: t, bbox: [10, i * 40, 800, 30], src: 'ia-ocr', uncertain: false })) }],
    lines: mlLines.map((t, i) => ({ id: `m${i}`, text: t, bbox: [10, i * 40, 800, 30], src: 'ia-ocr', uncertain: false })),
    sourceCounts: { 'ia-ocr': 2 },
    uncertainCount: 0,
    unplaced: 0,
  };
  const mlRes = P.cleanGarbledOcrPage(mlPage);
  assert.equal(mlRes.hiddenLines, 0);
  assert.equal(mlRes.trimmedLines, 0);
  assert.deepEqual(mlRes.page.lines.map((l) => l.text), mlLines);

  const ruLines = [
    'Институт востоковедения Российской академии наук',
    'Древние надписи Малабарского побережья Индии и их значение для истории.',
  ];
  const ruCtx = P.analyzeOcrPageScripts(ruLines);
  assert.equal(ruCtx.pageIsCyrillic, true);
  assert.equal(P.cleanGarbledOcrLine(ruLines[0], ruCtx).text, ruLines[0]);
  assert.equal(P.cleanGarbledOcrLine(ruLines[1], ruCtx).text, ruLines[1]);

  // cleanGarbledOcrPage preserves original line id and bbox without mutating raw page
  const dictRaw = {
    width: 4093,
    height: 5215,
    regions: [
      {
        type: 'paragraph',
        handwritten: false,
        lines: [
          { id: 'ia_p224_l15', text: 'Sieve , if £?|jj CK> £$£>L_» *', bbox: [408, 764, 721, 83], src: 'ia-ocr', uncertain: false },
          { id: 'ia_p224_l17', text: 'ryrr uj &.£ 0 ®xi, tJ^v5ft■', bbox: [473, 911, 1012, 72], src: 'ia-ocr', uncertain: false },
        ],
      },
    ],
    lines: [
      { id: 'ia_p224_l15', text: 'Sieve , if £?|jj CK> £$£>L_» *', bbox: [408, 764, 721, 83], src: 'ia-ocr', uncertain: false },
      { id: 'ia_p224_l17', text: 'ryrr uj &.£ 0 ®xi, tJ^v5ft■', bbox: [473, 911, 1012, 72], src: 'ia-ocr', uncertain: false },
    ],
    sourceCounts: { 'ia-ocr': 2 },
    uncertainCount: 0,
    unplaced: 0,
  };
  const dictRes = P.cleanGarbledOcrPage(dictRaw);
  assert.equal(dictRes.hiddenLines, 1);
  assert.equal(dictRes.trimmedLines, 1);
  assert.equal(dictRes.page.lines.length, 1);
  assert.equal(dictRes.page.lines[0].id, 'ia_p224_l15');
  assert.deepEqual(dictRes.page.lines[0].bbox, [408, 764, 721, 83]);
  assert.equal(dictRes.page.lines[0].text, 'Sieve');
  assert.equal(dictRaw.lines[0].text, 'Sieve , if £?|jj CK> £$£>L_» *');

  // cleanGarbledOcrSnippet: cleans Pagefind / inside.php listing excerpts while preserving <mark> and escaping HTML
  assert.equal(
    P.cleanGarbledOcrSnippet(
      ':mk W I Siclcral, &lt;jo%a*.(2*$£ &lt;rW«t»5«* ©35«5 Siege, (Qs$#;a&gt;f*&gt;«. 7 i J» foyfiege, ^f5^*£»9;L_tGUfr©«6j50®;. Siege, <mark>royal</mark> liege,\' (TT S : Ttf d’JTLO . Sieve , if £?|jj CK&gt; £$£&gt;L_» *'
    ),
    'Siclcral · Siege · foyfiege · Siege, <mark>royal</mark> liege · Sieve'
  );
  assert.equal(
    P.cleanGarbledOcrSnippet(
      '&gt;. ig - | s- = BY FRANCIS BUCHANAN, M. Dd. = FELLOW OF THE <mark>ROYAL</mark> SOCIETY'
    ),
    'BY FRANCIS BUCHANAN, M. Dd. FELLOW OF THE <mark>ROYAL</mark> SOCIETY'
  );
  assert.equal(
    P.cleanGarbledOcrSnippet(
      'from his hearers re~ muneration in the shape of 100,000 cows, 1000 elephants and other <mark>royal</mark> donations. 14.'
    ),
    'from his hearers re~ muneration in the shape of 100,000 cows, 1000 elephants and other <mark>royal</mark> donations. 14.'
  );
  assert.equal(
    P.cleanGarbledOcrSnippet(
      'ыў бет ber ri өл) ощ Lotg-&amp; air шт From inked impressions of <mark>Tiruvalla</mark> plates (BGT 5 5 ao MENOS'
    ),
    'From inked impressions of <mark>Tiruvalla</mark> plates · MENOS'
  );
  assert.equal(
    P.cleanGarbledOcrSnippet('സർ ഐസക് <mark>ന്യൂട്ടൻ</mark> ഭൂഗുരുത്വാകർഷണ നിയമം ആവിഷ്കരിച്ചു.'),
    'സർ ഐസക് <mark>ന്യൂട്ടൻ</mark> ഭൂഗുരുത്വാകർഷണ നിയമം ആവിഷ്കരിച്ചു.'
  );
  assert.equal(
    P.cleanGarbledOcrSnippet('<img src=x onerror=alert(1)> <mark>Royal</mark> &lt;script&gt;x&lt;/script&gt; Society'),
    '<mark>Royal</mark> · Society'
  );

  // Wrong-script Indic garble (e.g. English prose read by Tamil `-l tam`) is dropped,
  // while genuine Tamil inscription lines (including editorial brackets & isolated digit slips)
  // and clean Indic numeric tables are preserved intact.
  const taCtx = P.analyzeOcrPageScripts
    ? P.analyzeOcrPageScripts(['இலைஞத்துக்கு மேலெல்லை மேல்காணியார்'])
    : { pageIsIndic: true, pageIsCyrillic: false };
  assert.equal(P.cleanGarbledOcrLine('1970 மாகப710168 00 நா கரர்தம த ஏக்கப்\u200c', taCtx).keep, false);
  assert.equal(P.cleanGarbledOcrLine('706, ஈமற்ர்ட/0ச0்\u200c /ரசமார்ற(௦ய 1௭ சரதா&௭60.', taCtx).keep, false);
  assert.equal(P.cleanGarbledOcrLine('சீசா 20124௪: 7796 மரம்ச', taCtx).keep, false);
  assert.equal(
    P.cleanGarbledOcrLine('1]. இலைஞத்துக்கு மேலெல்லை மேல்காணியார் குளத்துக்கும் பிடாரி கோயிலுக்குங்-', taCtx).keep,
    true
  );
  const taSlip = 'திக்சாணல்\u200c 2கரவாக இலை[ஞ] சதா ட சென்றுவருவன சிற்றிடைச்செ தென்வா.';
  assert.deepEqual(P.cleanGarbledOcrLine(taSlip, taCtx), { keep: true, text: taSlip, trimmed: false });
  const mlStats = 'തന്റെ 116, ന്യൂട്ടന്റെ 112, അദ്ദേഹത്തിന്റെ 41, അതിന്റെ 28';
  assert.equal(P.cleanGarbledOcrLine(mlStats, { pageIsIndic: true, pageIsCyrillic: false }).keep, true);
}

// 14. Relevance-first default sorting & search relevance scoring
{
  const qNewton = P.parseWithGrammar('newton');
  assert.equal(qNewton.sortBy, 'relevance');
  assert.equal(qNewton.sortOrder, 'desc');
  assert.equal(qNewton.sortExplicit, false);

  const qNewtonOldest = P.parseWithGrammar('newton oldest first');
  assert.equal(qNewtonOldest.sortBy, 'year');
  assert.equal(qNewtonOldest.sortOrder, 'asc');
  assert.equal(qNewtonOldest.sortExplicit, true);

  const qNewtonRelExplicit = P.parseWithGrammar('books about newton by relevance');
  assert.equal(qNewtonRelExplicit.sortBy, 'relevance');
  assert.equal(qNewtonRelExplicit.sortOrder, 'desc');
  assert.equal(qNewtonRelExplicit.sortExplicit, true);

  const qFilterOnly = P.parseWithGrammar('Malayalam books before 1900');
  assert.equal(qFilterOnly.sortBy, 'year');
  assert.equal(qFilterOnly.sortOrder, 'asc');

  const newtonBook = {
    id: '38871',
    title: 'സർ ഐസക്ക് ന്യൂട്ടൻ - പി. ശ്രീധരൻ പിള്ള',
    displayTitle: 'സർ ഐസക്ക് ന്യൂട്ടൻ - പി. ശ്രീധരൻ പിള്ള',
    altTitle: 'Sir Isaac Newton - P. Sreedharan Pillai',
    authors: ['പി. ശ്രീധരൻ പിള്ള'],
    normAuthors: P.normalizeSearchText('പി. ശ്രീധരൻ പിള്ള'),
  };
  const passingMention = {
    id: 'ia:lettresparunoffi00leco',
    title: 'Lettres par un officier du Centième régiment, contenant un détail exact de la guerre dernière sur la côte de Malabar',
    displayTitle: 'Lettres par un officier du Centième régiment, contenant un détail exact de la guerre dernière sur la côte de Malabar',
    altTitle: '',
    authors: ['Le Couteur, John'],
    normAuthors: P.normalizeSearchText('Le Couteur, John'),
  };
  const multiPageOcrOnly = {
    id: 'ia:physics_reader',
    title: 'Elements of Natural Philosophy for Indian Schools',
    displayTitle: 'Elements of Natural Philosophy for Indian Schools',
    altTitle: '',
    authors: ['Smith, A.'],
    normAuthors: P.normalizeSearchText('Smith, A.'),
  };
  const longTitleMention = {
    id: 'ia:long_title',
    title: 'A Complete Historical Survey of Mathematics Astronomy Optics and Classical European Science Including Notes on Newton and Contemporaries in Malabar',
    displayTitle: 'A Complete Historical Survey of Mathematics Astronomy Optics and Classical European Science Including Notes on Newton and Contemporaries in Malabar',
    altTitle: '',
    authors: [],
    normAuthors: '',
  };

  const scNewton = P.computeSearchRelevance(newtonBook, {
    rawKeywords: ['newton'],
    normKeywords: ['newton'],
    ocrHit: { pageCountHits: 8, totalHits: 12 },
  });
  const scPassing = P.computeSearchRelevance(passingMention, {
    rawKeywords: ['newton'],
    normKeywords: ['newton'],
    ocrHit: { pageCountHits: 1, totalHits: 1 },
  });
  const scMultiOcr = P.computeSearchRelevance(multiPageOcrOnly, {
    rawKeywords: ['newton'],
    normKeywords: ['newton'],
    ocrHit: { pageCountHits: 12, totalHits: 20 },
  });
  const scLongTitle = P.computeSearchRelevance(longTitleMention, {
    rawKeywords: ['newton'],
    normKeywords: ['newton'],
    ocrHit: null,
  });

  assert.ok(scNewton > scLongTitle, `Focused title + OCR (${scNewton}) should outrank verbose title (${scLongTitle})`);
  assert.ok(scNewton > scMultiOcr, `Title + OCR (${scNewton}) should outrank OCR-only multi-page (${scMultiOcr})`);
  assert.ok(scMultiOcr > scPassing, `Multi-page OCR (${scMultiOcr}) should outrank 1-page passing mention (${scPassing})`);

  // Cross-script Manglish phonetic title match ("angaganitham" -> "അങ്കഗണിതം")
  const mathBook = {
    id: '101',
    title: 'അങ്കഗണിതം',
    displayTitle: 'അങ്കഗണിതം',
    altTitle: '',
    authors: [],
    normAuthors: '',
    phoneticProfile: P.buildPhoneticProfile('അങ്കഗണിതം'),
  };
  const scPhonetic = P.computeSearchRelevance(mathBook, {
    rawKeywords: ['angaganitham'],
    normKeywords: ['angaganitham'],
    ocrHit: null,
  });
  assert.ok(scPhonetic >= 350, `Cross-script phonetic title match should score strongly (got ${scPhonetic})`);
}

// 15. OCR coverage & script category bucket classification + 3-state cross-axis filtering
{
  const lotNative = { id: 'ia:Anangarangam', pageCount: 152, ocr: { p: 152, s: ['ml'] } };
  const lotUnkPages = { id: 'ia:dli_full', pageCount: null, ocr: { p: 0, s: ['en'], f: 1 } };
  const someSpecimen = { id: '123', pageCount: 167, ocr: { p: 25, t: 167, s: ['ml', 'en'] } };
  const fullShortBook = { id: '124', pageCount: 33, ocr: { p: 33, t: 33, s: ['ml'] } };
  const eurOcr = { id: 'bsb:1', pageCount: 220, ocr: { p: 220, s: ['de'] } };
  const noOcr = { id: 'eap:1', pageCount: 90, ocr: null };
  const gpuraWithIaMirror = {
    id: '999',
    pageCount: 180,
    ocr: null,
    editionCopies: [{ id: '999', ocr: null }, { id: 'ia:mirror', pageCount: 180, ocr: { p: 180, s: ['en'] } }],
  };

  assert.deepEqual(P.classifyItemOcrBuckets(lotNative), ['lot', 'native']);
  assert.deepEqual(P.classifyItemOcrBuckets(lotUnkPages), ['lot', 'english']);
  assert.deepEqual(P.classifyItemOcrBuckets(someSpecimen), ['some', 'native', 'english']);
  assert.deepEqual(P.classifyItemOcrBuckets(fullShortBook), ['lot', 'native']);
  assert.deepEqual(P.classifyItemOcrBuckets(eurOcr), ['lot', 'european']);
  assert.deepEqual(P.classifyItemOcrBuckets(noOcr), ['none']);
  assert.deepEqual(P.classifyItemOcrBuckets(gpuraWithIaMirror), ['lot', 'english']);

  // Cross-axis AND (coverage + script) vs within-axis OR
  assert.equal(P.matchesOcrFilter(lotNative, ['lot', 'native'], []), true);
  assert.equal(P.matchesOcrFilter(lotUnkPages, ['lot', 'native'], []), false);
  assert.equal(P.matchesOcrFilter(someSpecimen, ['lot', 'native'], []), false);
  assert.equal(P.matchesOcrFilter(someSpecimen, ['some', 'native'], []), true);
  assert.equal(P.matchesOcrFilter(someSpecimen, ['lot', 'some'], []), true);
  assert.equal(P.matchesOcrFilter(noOcr, [], ['none']), false);
  assert.equal(P.matchesOcrFilter(someSpecimen, [], ['none']), true);
}

// 16. Plain-English retrieval error diagnostics (what happened, impact, error code, URL)
{
  const wiki400 = P.describeRetrievalError({
    source: 'Page 9 scan',
    url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/4/44/Kannassa_Ramayanam_Balakandam.pdf/page9-2560px-Kannassa_Ramayanam_Balakandam.pdf.jpg',
    message: 'HTTP 400',
    page: 9,
    isResUpgrade: true,
    hasVisibleScan: true,
  });
  assert.equal(wiki400.code, 'HTTP 400 Bad Request');
  assert.equal(wiki400.host, 'thumb.wikimedia.org');
  assert.equal(wiki400.hostLabel, 'Wikimedia Commons');
  assert.ok(wiki400.title.includes('High-resolution zoom') && wiki400.title.includes('Page 9'));
  assert.ok(wiki400.whatHappened.includes('Wikimedia Commons') && wiki400.whatHappened.includes('standard thumbnail widths'));
  assert.ok(wiki400.impact.includes('standard scan already shown') && wiki400.impact.includes('OCR text'));
  assert.ok(wiki400.copyText.includes('HTTP 400 Bad Request') && wiki400.copyText.includes('thumb.wikimedia.org'));

  const ia429 = P.describeRetrievalError({
    source: 'Page 14 scan',
    url: 'https://iiif.archive.org/image/iiif/2/foo/full/1100,/0/default.jpg',
    message: 'HTTP 429',
    page: 14,
    isResUpgrade: false,
    hasVisibleScan: false,
  });
  assert.equal(ia429.code, 'HTTP 429 Too Many Requests');
  assert.ok(ia429.title.includes('Could not load Page 14 scan'));
  assert.ok(ia429.whatHappened.includes('Internet Archive') && ia429.whatHappened.includes('rate-limited'));
  assert.ok(ia429.impact.includes('Page 14 scan image cannot be displayed') && ia429.impact.includes('Other pages'));

  const ocr503 = P.describeRetrievalError({
    source: 'OCR text',
    url: 'https://beniza.github.io/gpura-corpus/specimen/foo/data/p009.json',
    message: 'HTTP 503',
    page: 9,
  });
  assert.equal(ocr503.kind, 'ocr');
  assert.equal(ocr503.code, 'HTTP 503 Service Unavailable');
  assert.ok(ocr503.title.includes('OCR text unavailable for Page 9'));
  assert.ok(ocr503.impact.includes('page scan images and annotations remain usable'));

  const corsErr = P.describeRetrievalError({
    source: 'PDF Viewer',
    url: 'https://gpura.org/files/original/abc.pdf',
    message: 'Network/CORS error (Failed to fetch)',
  });
  assert.equal(corsErr.kind, 'pdf');
  assert.equal(corsErr.code, 'Network / CORS Error');
  assert.ok(corsErr.whatHappened.includes('Granthappura') && corsErr.whatHappened.includes('CORS'));
  assert.ok(corsErr.impact.includes('In-page PDF rendering is unavailable'));
}

// 17. Historical script filters (Vatteluttu, Grantha, Kolezhuthu, Brahmi), ligature normalization & Telugu
{
  assert.equal(P.LANGUAGE_LABELS.te, 'Telugu');
  assert.equal(P.SCRIPT_LABELS.vatt, 'Vatteluttu');
  assert.equal(P.SCRIPT_LABELS.grantha, 'Grantha');
  assert.equal(P.SCRIPT_LABELS.kole, 'Kolezhuthu');
  assert.equal(P.SCRIPT_LABELS.brahmi, 'Brahmi');

  assert.equal(
    P.normalizeSearchText('Elements of South-Indian Palæography'),
    'elements of south-indian palaeography'
  );

  const fVatt = P.parseWithGrammar('vatteluttu');
  assert.deepEqual(fVatt.scripts, ['vatt']);
  assert.equal(fVatt.script, 'vatt');
  assert.deepEqual(fVatt.keywords, []);

  const fVattMl = P.parseWithGrammar('വട്ടെഴുത്ത് inscriptions');
  assert.deepEqual(fVattMl.scripts, ['vatt']);
  assert.deepEqual(fVattMl.keywords, ['inscriptions']);

  const fNegVatt = P.parseWithGrammar('non-vatteluttu books');
  assert.deepEqual(fNegVatt.excludeScripts, ['vatt']);
  assert.deepEqual(fNegVatt.types, ['book']);

  const fKole = P.parseWithGrammar('kolezhuthu records');
  assert.deepEqual(fKole.scripts, ['kole']);
  assert.deepEqual(fKole.keywords, []);

  const fGranthaScript = P.parseWithGrammar('grantha script');
  assert.deepEqual(fGranthaScript.scripts, ['grantha']);
  assert.deepEqual(fGranthaScript.keywords, []);

  // Bare "grantham" / Malayalam "ഗ്രന്ഥം" must NOT trigger Grantha script filter
  const fBookWord = P.parseWithGrammar('ഗ്രന്ഥവിഹാരം');
  assert.deepEqual(fBookWord.scripts, []);
  assert.deepEqual(fBookWord.keywords, ['ഗ്രന്ഥവിഹാരം']);

  // "Tamil script" maps to script filter rather than language filter
  const fTaScript = P.parseWithGrammar('tamil script');
  assert.deepEqual(fTaScript.scripts, ['ta']);
  assert.deepEqual(fTaScript.languages, []);

  // Telugu language filter
  const fTelugu = P.parseWithGrammar('Telugu inscriptions');
  assert.deepEqual(fTelugu.languages, ['te']);
  assert.deepEqual(fTelugu.keywords, ['inscriptions']);

  // detectItemScriptKeys merges title script + curated docScripts + auto-inferred rules without Brahmin false positive
  const burnellKeys = P.detectItemScriptKeys({
    title: 'Elements of South-Indian Palæography',
    docScripts: ['vatt', 'grantha', 'brahmi'],
  });
  assert.deepEqual(burnellKeys, ['lat', 'vatt', 'grantha', 'brahmi']);

  const brahminKeys = P.detectItemScriptKeys({
    title: 'Grievances of the Malayala Brahmin Jenmies / മലയാളം ബ്രാഹ്മിന്‍ ജന്മിമാരുടെ',
    docScripts: [],
  });
  assert.ok(!brahminKeys.includes('brahmi'), `Brahmin word must not match brahmi script: ${brahminKeys}`);

  // Series coalescing handles "(YYYY to YYYY)" year ranges cleanly (e.g. ARSIE / ARIE)
  const arsie1 = P.extractSeriesInfo('Annual Report on South-Indian Epigraphy (1923 to 1924)', 'arsie1');
  const arsie2 = P.extractSeriesInfo('Annual Report on South-Indian Epigraphy (1924 to 1925)', 'arsie2');
  const arsie3 = P.extractSeriesInfo('Annual Report on South-Indian Epigraphy, Vol. I (1907 to 1937)', 'arsie3');
  assert.equal(arsie1.key, 'annualreportonsouthindianepigraphy');
  assert.equal(arsie2.key, arsie1.key);
  assert.equal(arsie3.key, arsie1.key);
  assert.equal(arsie1.displayTitle, 'Annual Report on South-Indian Epigraphy');
  assert.equal(arsie1.issueLabel, '(1923 to 1924)');
}

// 18. Scan quality classification, filtering, grammar parsing & quality-ranked edition copy linking
{
  assert.equal(P.getItemScanQuality({ source: 'gpura' }), 'hi');
  assert.equal(P.getItemScanQuality({ source: 'bsb' }), 'hi');
  assert.equal(P.getItemScanQuality({ source: 'ia', scanQuality: 'bw' }), 'bw');
  assert.equal(P.getItemScanQuality({ source: 'ia', q: 'low' }), 'low');
  assert.equal(P.getItemScanQuality({ source: 'ia' }), '');

  assert.equal(P.matchesScanQualityFilter({ source: 'ia', scanQuality: 'hi' }, ['hi'], []), true);
  assert.equal(P.matchesScanQualityFilter({ source: 'ia', scanQuality: 'bw' }, ['hi'], []), false);
  assert.equal(P.matchesScanQualityFilter({ source: 'ia', scanQuality: 'bw' }, [], ['bw']), false);
  assert.equal(P.matchesScanQualityFilter({ source: 'gpura' }, [], ['bw']), true);

  const fColor = P.parseWithGrammar('Epigraphia Indica color scans');
  assert.deepEqual(fColor.quality, ['hi']);
  assert.deepEqual(fColor.keywords, ['Epigraphia', 'Indica']);

  const fNoBw = P.parseWithGrammar('non-bitonal inscriptions');
  assert.deepEqual(fNoBw.excludeQuality, ['bw']);
  assert.deepEqual(fNoBw.keywords, ['inscriptions']);

  const fBw = P.parseWithGrammar('1-bit b&w scans');
  assert.deepEqual(fBw.quality, ['bw']);
  assert.deepEqual(fBw.keywords, []);

  // Bare word "color" without "scans/copies/books" must stay a keyword
  const fTitleColor = P.parseWithGrammar('color theory');
  assert.deepEqual(fTitleColor.quality, []);
  assert.deepEqual(fTitleColor.keywords, ['color', 'theory']);

  // Same-archive IA copies of identical edition link and auto-promote Color over 1-bit B&W
  const dliCopy = {
    id: 'ia:in.ernet.dli.2015.70004',
    source: 'ia',
    sourceId: 'in.ernet.dli.2015.70004',
    title: 'Epigraphia Indica, Vol. II',
    displayTitle: 'Epigraphia Indica, Vol. II',
    year: 1894,
    pageCount: 614,
    scanQuality: 'bw',
    seriesInfo: P.extractSeriesInfo('Epigraphia Indica, Vol. II', 'ia:in.ernet.dli.2015.70004'),
  };
  const scribeCopy = {
    id: 'ia:epigraphiaindica02bhan',
    source: 'ia',
    sourceId: 'epigraphiaindica02bhan',
    title: 'Epigraphia Indica, Vol. II',
    displayTitle: 'Epigraphia Indica, Vol. II',
    year: 1894,
    pageCount: 624,
    scanQuality: 'hi',
    seriesInfo: P.extractSeriesInfo('Epigraphia Indica, Vol. II', 'ia:epigraphiaindica02bhan'),
  };
  const vol3Diff = {
    id: 'ia:mpl.411.754.epi.3.207',
    source: 'ia',
    sourceId: 'mpl.411.754.epi.3.207',
    title: 'Epigraphia Indica, Vol. III',
    displayTitle: 'Epigraphia Indica, Vol. III',
    year: 1894,
    pageCount: 482,
    scanQuality: 'hi',
    seriesInfo: P.extractSeriesInfo('Epigraphia Indica, Vol. III', 'ia:mpl.411.754.epi.3.207'),
  };
  const clusters = P.linkEditionCopies([dliCopy, scribeCopy, vol3Diff]);
  assert.equal(clusters.length, 1);
  assert.equal(clusters[0][0].id, 'ia:epigraphiaindica02bhan');
  assert.equal(clusters[0][1].id, 'ia:in.ernet.dli.2015.70004');
  assert.equal(vol3Diff.editionCopies, null);

  // Sequential multi-volume IA scans differing only in volume digits must NEVER merge
  const buch2 = {
    id: 'ia:journeyfrommadra02hami',
    source: 'ia',
    sourceId: 'journeyfrommadra02hami',
    title: 'A Journey from Madras through Mysore, Canara, and Malabar',
    displayTitle: 'A Journey from Madras through Mysore, Canara, and Malabar',
    year: 1807,
    pageCount: 602,
    scanQuality: 'hi',
    seriesInfo: P.extractSeriesInfo('A Journey from Madras through Mysore, Canara, and Malabar', 'ia:journeyfrommadra02hami'),
  };
  const buch3 = {
    id: 'ia:journeyfrommadra03hami',
    source: 'ia',
    sourceId: 'journeyfrommadra03hami',
    title: 'A Journey from Madras through Mysore, Canara, and Malabar',
    displayTitle: 'A Journey from Madras through Mysore, Canara, and Malabar',
    year: 1807,
    pageCount: 618,
    scanQuality: 'hi',
    seriesInfo: P.extractSeriesInfo('A Journey from Madras through Mysore, Canara, and Malabar', 'ia:journeyfrommadra03hami'),
  };
  assert.equal(P.linkEditionCopies([buch2, buch3]).length, 0);

  const coalesced = P.coalesceEditionCopies([dliCopy, scribeCopy, vol3Diff]);
  assert.deepEqual(
    coalesced.map((x) => x.id),
    ['ia:epigraphiaindica02bhan', 'ia:mpl.411.754.epi.3.207']
  );

  // Relevance gently boosts Color/Grayscale over 1-bit B&W on identical title match
  const relHi = P.computeSearchRelevance(
    { ...scribeCopy, normTitle: P.normalizeSearchText(scribeCopy.title), normAuthors: '' },
    { rawKeywords: ['epigraphia', 'indica'], normKeywords: ['epigraphia', 'indica'] }
  );
  const relBw = P.computeSearchRelevance(
    { ...dliCopy, normTitle: P.normalizeSearchText(dliCopy.title), normAuthors: '' },
    { rawKeywords: ['epigraphia', 'indica'], normKeywords: ['epigraphia', 'indica'] }
  );
  assert.ok(relHi > relBw, `Expected Color relevance (${relHi}) > B&W (${relBw})`);
}

// 24. Holding-library (UB Tübingen shelfmark) copy linking & unreachable-archive routing
{
  const mk = (id, source, title, year, extra) => ({
    id,
    source,
    sourceId: id.includes(':') ? id.slice(id.indexOf(':') + 1) : id,
    title,
    displayTitle: title,
    year,
    pageCount: 375,
    seriesInfo: P.extractSeriesInfo(title, id),
    ...extra,
  });
  // Same Tübingen object under different titles, scripts, and even a missing year
  const iaMirror = mk('ia:dli.mal.MaI792-1', 'ia', 'മലയാളം-പോർത്തുഗീസ് നിഘണ്ടു – വാല്യം 1', 1745, {
    tueId: 'MaI792-1',
    scanQuality: 'hi',
  });
  const commonsCopy = mk(
    'commons:MaI792-1.pdf',
    'commons',
    '[Malayāḷam - Portuguese - English Dictionary Vol. I] (MaI792-1)',
    1745,
    { tueId: 'MaI792-1' }
  );
  const tuebOriginal = mk('tueb:MaI792-1', 'tueb', 'Malayalam Portuguese Dictionary', null, { tueId: 'MaI792-1' });
  const vol2 = mk('ia:dli.mal.MaI792-2', 'ia', 'മലയാളം-പോർത്തുഗീസ് നിഘണ്ടു – വാല്യം 2', 1745, {
    tueId: 'MaI792-2',
    scanQuality: 'hi',
  });
  const unrelated = mk('ia:somethingelse', 'ia', 'Some Other Book', 1745, {});
  P.setDegradedSources([]);
  const holdingClusters = P.linkEditionCopies([iaMirror, commonsCopy, tuebOriginal, vol2, unrelated]);
  assert.equal(holdingClusters.length, 1);
  assert.deepEqual(
    holdingClusters[0].map((x) => x.id),
    ['ia:dli.mal.MaI792-1', 'tueb:MaI792-1', 'commons:MaI792-1.pdf']
  );
  // A different volume of the same set (different shelfmark id) never merges
  assert.equal(vol2.editionCopies, null);
  assert.equal(unrelated.editionCopies, null);
  assert.deepEqual(
    P.coalesceEditionCopies([iaMirror, commonsCopy, tuebOriginal, vol2, unrelated]).map((x) => x.id),
    ['ia:dli.mal.MaI792-1', 'ia:dli.mal.MaI792-2', 'ia:somethingelse']
  );

  // While an archive is unreachable, its copy stays linked but is never the default
  P.setDegradedSources(['tueb']);
  assert.equal(P.isDegradedSource('tueb'), true);
  const degradedClusters = P.linkEditionCopies([tuebOriginal, commonsCopy]);
  assert.deepEqual(
    degradedClusters[0].map((x) => x.id),
    ['commons:MaI792-1.pdf', 'tueb:MaI792-1']
  );
  P.setDegradedSources([]);
  assert.equal(P.isDegradedSource('tueb'), false);
  assert.deepEqual(
    P.linkEditionCopies([tuebOriginal, commonsCopy])[0].map((x) => x.id),
    ['tueb:MaI792-1', 'commons:MaI792-1.pdf']
  );

  // A shelfmark group merges with the title-and-year cluster one member already has
  const gpuraIndulekha = mk('4711', 'gpura', '1890 - ഇന്ദുലേഖ - രണ്ടാം പതിപ്പ്', 1890, { tueId: 'CiXIV270' });
  const wsIndulekha = mk('ws:Indulekha_1890.pdf', 'ws', '1890 - ഇന്ദുലേഖ - രണ്ടാം പതിപ്പ്', 1890, {});
  const iaIndulekha = mk('ia:dli.mal.CiXIV270', 'ia', 'Indulekha (Second Edition)', 1890, {
    tueId: 'CiXIV270',
    scanQuality: 'hi',
  });
  const mergedClusters = P.linkEditionCopies([gpuraIndulekha, wsIndulekha, iaIndulekha]);
  assert.equal(mergedClusters.length, 1);
  assert.equal(mergedClusters[0].length, 3);
  assert.equal(mergedClusters[0][0].id, '4711');
  assert.ok(
    gpuraIndulekha.editionCopies === wsIndulekha.editionCopies &&
      wsIndulekha.editionCopies === iaIndulekha.editionCopies
  );
  assert.equal(P.coalesceEditionCopies([gpuraIndulekha, wsIndulekha, iaIndulekha]).length, 1);

  // Known archive-side restriction replaces the generic timeout wording
  const notice =
    'UB Tübingen has limited OpenDigi and the Hermann Gundert Portal to its campus network and VPN since the November 2026 cyberattacks, so this scan cannot load from Tübingen right now.';
  const timedOut = P.describeRetrievalError({
    source: 'Manifest API',
    url: 'https://opendigi.ub.uni-tuebingen.de/opendigi/MaI780/manifest',
    message: 'Request timed out',
    sourceNotice: notice,
  });
  assert.ok(timedOut.whatHappened.startsWith(notice));
  assert.ok(timedOut.whatHappened.includes('Request Timeout'));
  assert.ok(timedOut.copyText.includes(notice));
  const notFound = P.describeRetrievalError({
    source: 'Manifest API',
    url: 'https://opendigi.ub.uni-tuebingen.de/opendigi/MaI780/manifest',
    message: 'HTTP 404',
    sourceNotice: notice,
  });
  assert.ok(!notFound.whatHappened.includes('cyberattacks'));
  assert.equal(P.LANGUAGE_LABELS.tcy, 'Tulu');
}

// 25. Raw OCR code-point matching, multi-copy OCR ranking, manuscript suppression, and Indic garble tightening
{
  // Spec matching, Unicode escape parsing, raw needle resolution, and readable chip labels
  assert.equal(P.matchOcrCharSpec('\u200c').key, 'zwnj');
  assert.equal(P.matchOcrCharSpec('U+200C').key, 'zwnj');
  assert.equal(P.matchOcrCharSpec('\\u200c').key, 'zwnj');
  assert.equal(P.matchOcrCharSpec('zwnj').key, 'zwnj');
  assert.equal(P.matchOcrCharSpec('ZWJ').key, 'zwj');
  assert.equal(P.matchOcrCharSpec('legacy-chillu').key, 'legacyChillu');
  assert.equal(P.matchOcrCharSpec('ന\u0d4d\u200d').key, 'legacyChillu');
  assert.equal(P.matchOcrCharSpec('U+0D4E').key, 'dotReph');
  assert.equal(P.matchOcrCharSpec('ൻ്റ').key, 'ntaChillu');
  assert.equal(P.matchOcrCharSpec('ന്റ').key, 'ntaNa');
  assert.equal(P.matchOcrCharSpec('ൻെറ').key, 'nteVisual');
  assert.equal(P.matchOcrCharSpec('U+200B'), null);

  assert.deepEqual(P.parseUnicodeEscapeToken('U+200B'), { cp: 0x200b, char: '\u200b', hex: '200B' });
  assert.deepEqual(P.parseUnicodeEscapeToken('\\u0d3a'), { cp: 0x0d3a, char: 'ഺ', hex: '0D3A' });
  assert.equal(P.parseUnicodeEscapeToken('U+D800'), null);

  assert.equal(P.resolveRawSearchNeedle('U+200C'), '\u200c');
  assert.equal(P.resolveRawSearchNeedle('ന\u0d4d\u200d'), 'ന\u0d4d\u200d');
  assert.equal(P.resolveRawSearchNeedle('U+200B'), '\u200b');
  assert.equal(P.formatKeywordChipLabel('\u200c'), 'ZWNJ [U+200C]');
  assert.equal(P.formatKeywordChipLabel('U+200B'), 'ZWSP [U+200B]');
  assert.equal(P.formatKeywordChipLabel('U+0D3A'), 'ഺ [U+0D3A]');
  assert.equal(P.normalizeSearchText('\u200b'), '');
  assert.equal(P.matchesPhoneticQuery('\u200b', { pkTokens: ['abc'], plTokens: ['abc'] }), false);

  // Grammar preserves ZWNJ, escapes, and compound tokens without dropping them
  assert.deepEqual(P.parseWithGrammar('\u200c').keywords, ['\u200c']);
  assert.deepEqual(P.parseWithGrammar('newton U+200C').keywords, ['newton', 'U+200C']);
  assert.deepEqual(P.parseWithGrammar('legacy-chillu').keywords, ['legacy-chillu']);

  // findOcrLineMatchRanges resolves escapes/aliases to literal raw needles and matches in lines
  const zwnjRanges = P.findOcrLineMatchRanges([{ id: 'l1', text: 'അ\u200cവൻ' }], 'U+200C');
  assert.equal(zwnjRanges.hitCount, 1);
  assert.deepEqual(zwnjRanges.byLineId.get('l1'), [[1, 2]]);
  const zwjRanges = P.findOcrLineMatchRanges([{ id: 'l2', text: 'അവ\u0d28\u0d4d\u200d' }], 'zwj');
  assert.equal(zwjRanges.hitCount, 1);
  assert.deepEqual(zwjRanges.byLineId.get('l2'), [[4, 5]]);
  const chilluRanges = P.findOcrLineMatchRanges([{ id: 'l3', text: 'അവ\u0d28\u0d4d\u200d' }], 'legacy-chillu');
  assert.equal(chilluRanges.hitCount, 1);

  // Manuscript auto-OCR suppression vs. curated manuscript OCR
  const iaMs = { id: 'ia:ms1', source: 'ia', type: 'manuscript', ocr: { p: 55, s: ['ml'] }, pageCount: 55 };
  const bsbMs = { id: 'bsb:ms2', source: 'bsb', type: 'manuscript', ocr: { p: 10, s: ['de'] }, pageCount: 10 };
  const wsMs = { id: 'ws:ms3', source: 'ws', type: 'manuscript', ocr: { p: 55, s: ['ml'] }, pageCount: 55 };
  const gpMs = { id: '99', source: 'gpura', type: 'manuscript', ocr: { p: 55, s: ['ml'] }, pageCount: 55 };
  const iaBook = { id: 'ia:bk1', source: 'ia', type: 'book', ocr: { p: 55, s: ['ml'] }, pageCount: 55 };
  assert.equal(P.isOcrSuppressedForItem(iaMs), true);
  assert.equal(P.isOcrSuppressedForItem(bsbMs), true);
  assert.equal(P.isOcrSuppressedForItem(wsMs), false);
  assert.equal(P.isOcrSuppressedForItem(gpMs), false);
  assert.equal(P.hasUsableOcr(iaMs), false);
  assert.equal(P.hasUsableOcr(wsMs), true);
  assert.equal(P.hasUsableOcr(gpMs), true);
  assert.equal(P.hasUsableOcr(iaBook), true);
  assert.equal(P.hasCuratedOcr(gpMs), true);
  assert.equal(P.hasCuratedOcr(iaBook), false);
  assert.deepEqual(P.classifyItemOcrBuckets(iaMs), ['none']);
  assert.ok(P.classifyItemOcrBuckets(wsMs).includes('lot'));
  assert.ok(P.classifyItemOcrBuckets(gpMs).includes('lot'));

  // Copy ranking prefers curated OCR over bare source priority at equal scan quality
  const mkCopy = (id, source, extra) => ({
    id,
    source,
    sourceId: id.includes(':') ? id.slice(id.indexOf(':') + 1) : id,
    title: 'Sample Work',
    displayTitle: 'Sample Work',
    year: 1900,
    pageCount: 100,
    scanQuality: 'hi',
    seriesInfo: P.extractSeriesInfo('Sample Work', id),
    ...extra,
  });
  const gpNoOcr = mkCopy('101', 'gpura', {});
  const wsWithOcr = mkCopy('ws:sample', 'ws', { ocr: { p: 100, s: ['ml'] } });
  const iaWithOcr = mkCopy('ia:sample', 'ia', { ocr: { p: 100, s: ['ml'] } });
  const rankedCurated = P.linkEditionCopies([gpNoOcr, wsWithOcr])[0];
  assert.equal(rankedCurated[0].id, 'ws:sample');
  // At equal scan quality without curated OCR, source priority keeps gpura ahead of auto-OCR IA
  const rankedAuto = P.linkEditionCopies([iaWithOcr, gpNoOcr])[0];
  assert.equal(rankedAuto[0].id, '101');

  // coalesceEditionCopies promotes ocrHitsMap match or preferOcr sibling
  const linked = [gpNoOcr, iaWithOcr];
  P.linkEditionCopies(linked);
  assert.equal(P.coalesceEditionCopies(linked)[0].id, '101');
  assert.equal(P.coalesceEditionCopies(linked, { preferOcr: true })[0].id, 'ia:sample');
  const hitsMap = new Map([['ia:sample', { totalHits: 3 }]]);
  assert.equal(P.coalesceEditionCopies(linked, { ocrHitsMap: hitsMap })[0].id, 'ia:sample');

  // Tighter Indic garble detection drops fragmented palm-leaf auto-OCR and preserves valid Malayalam
  const palmLines = [
    '് ടടി പ ലം പിഛ് ക ച ി ധി ട് 4 ി ട്ട ലൂിി ീ ീ ച',
    'ന യി പിവി എ; നു',
    'ൊ ീ ാ ് ി',
  ];
  const palmCtx = P.analyzeOcrPageScripts(palmLines);
  assert.equal(P.cleanGarbledOcrLine(palmLines[0], palmCtx).keep, false);
  assert.equal(P.cleanGarbledOcrLine(palmLines[1], palmCtx).keep, false);
  assert.equal(P.cleanGarbledOcrLine(palmLines[2], palmCtx).keep, false);

  const validMlLines = [
    'അത് ആ ഒരു വീട്',
    'അതു നല്ലതു ആണു്.',
    'ക\u0d47\u0d3eഴിക്കോട് നഗരം',
    'ക\u0d46\u0d3eല്ലം, ക\u0d46\u0d57സല്യ',
  ];
  const validMlCtx = P.analyzeOcrPageScripts(validMlLines);
  assert.equal(P.cleanGarbledOcrLine(validMlLines[0], validMlCtx).keep, true);
  assert.equal(P.cleanGarbledOcrLine(validMlLines[1], validMlCtx).keep, true);
  assert.equal(P.cleanGarbledOcrLine(validMlLines[2], validMlCtx).keep, true);
  assert.equal(P.cleanGarbledOcrLine(validMlLines[3], validMlCtx).keep, true);
  assert.equal(P.cleanGarbledOcrLine('ലൂിി ളൂിി പ്ി', validMlCtx).keep, false);

  // 3-line fragmented palm leaf (2 hidden + 1 trimmed <= 3 letters) wipes the whole page
  const tinyPalmPage = {
    width: 1000,
    height: 300,
    lines: [
      { id: 'p1', text: palmLines[0], src: 'ia-ocr' },
      { id: 'p2', text: palmLines[1], src: 'ia-ocr' },
      { id: 'p3', text: 'വീട് ് ി ാ', src: 'ia-ocr' },
    ],
    regions: [
      {
        type: 'paragraph',
        lines: [
          { id: 'p1', text: palmLines[0], src: 'ia-ocr' },
          { id: 'p2', text: palmLines[1], src: 'ia-ocr' },
          { id: 'p3', text: 'വീട് ് ി ാ', src: 'ia-ocr' },
        ],
      },
    ],
    sourceCounts: { 'ia-ocr': 3 },
  };
  const wiped = P.cleanGarbledOcrPage(tinyPalmPage);
  assert.equal(wiped.page.lines.length, 0);
}

// 26. Minimal `:` preset syntax, `seq:` short-name parser, and immediate autocomplete
{
  // Tamil U+0BFA renamed from SIGN to NUMBER SIGN so `SIGN` never resolves as a standalone token
  const tamlSignInfo = P.describeUnicodeChars('\u0bfa')[0];
  assert.equal(tamlSignInfo.name, 'NUMBER SIGN');
  assert.equal(P.parseSeqExpression('seq:taml: SIGN').ok, false);
  assert.equal(P.parseSeqExpression('seq:taml: NUMBER_SIGN').text, '\u0bfa');

  // Default Malayalam + explicit Devanagari / Tamil + unknown script / unknown token
  const mlKra = P.parseSeqExpression('seq: KA VIRAMA RA');
  assert.equal(mlKra.ok, true);
  assert.equal(mlKra.script, 'mlym');
  assert.equal(mlKra.text, '\u0d15\u0d4d\u0d30');
  assert.equal(mlKra.matchedSpec, null);

  const mlCompact = P.parseSeqExpression('seq:KA VIRAMA RA');
  assert.equal(mlCompact.text, '\u0d15\u0d4d\u0d30');

  const devaKra = P.parseSeqExpression('seq:deva: KA VIRAMA RA');
  assert.equal(devaKra.ok, true);
  assert.equal(devaKra.script, 'deva');
  assert.equal(devaKra.text, '\u0915\u094d\u0930');

  const tamlKa = P.parseSeqExpression('seq:taml: KA SIGN_AA');
  assert.equal(tamlKa.ok, true);
  assert.equal(tamlKa.text, '\u0b95\u0bbe');

  const indexedSeq = P.parseSeqExpression('seq: CHILLU_N VIRAMA RRA');
  assert.equal(indexedSeq.ok, true);
  assert.equal(indexedSeq.matchedSpec.key, 'ntaChillu');
  assert.equal(P.matchOcrCharSpec('seq: CHILLU_N VIRAMA RRA').key, 'ntaChillu');

  // Single legacy-chillu sequence is NOT matched as exactFixed in main-bar seq:, while `:ml-zwj-chillu` is
  const singleChilluSeq = P.parseSeqExpression('seq: NA VIRAMA ZWJ');
  assert.equal(singleChilluSeq.ok, true);
  assert.equal(singleChilluSeq.text, '\u0d28\u0d4d\u200d');
  assert.equal(singleChilluSeq.matchedSpec, null);
  assert.equal(P.matchOcrCharSpec('seq: NA VIRAMA ZWJ'), null);
  assert.equal(P.matchOcrCharSpec(':ml-zwj-chillu').key, 'legacyChillu');
  assert.equal(P.matchOcrCharSpec(':ml-nta-chillu').key, 'ntaChillu');

  const badScript = P.parseSeqExpression('seq:xyz: KA');
  assert.equal(badScript.ok, false);
  assert.equal(badScript.unknownScript, 'xyz');
  assert.equal(P.parseSeqExpression('seq:').isEmpty, true);
  assert.equal(P.parseSeqExpression('seq:').ok, false);
  assert.deepEqual(P.parseSeqExpression('seq: KA NOPE').unknown, ['NOPE']);

  // Formatted sequence preview keeps ◌ on leading combining marks, bare ൎ, and badge on ZWJ
  assert.equal(P.formatUnicodeSequenceText('\u0d4d'), '\u25cc\u0d4d [U+0D4D]');
  assert.equal(P.formatUnicodeSequenceText('\u0d4e'), '\u0d4e [U+0D4E]');
  assert.equal(P.formatUnicodeSequenceText('\u0d28\u0d4d\u200d'), '\u0d28\u0d4d ZWJ [U+0D28 U+0D4D U+200D]');
  assert.equal(P.formatKeywordChipLabel('U+0D4D'), '\u25cc\u0d4d [U+0D4D]');
  assert.ok(P.formatKeywordChipLabel('seq:deva: KA VIRAMA RA').startsWith('Devanagari: \u0915\u094d\u0930'));

  // Grammar isolation: `:tamil` does not set language, `seq:` protects stopwords A/I, quotes stay literal
  const fColonLang = P.parseWithGrammar(':tamil');
  assert.deepEqual(fColonLang.languages, []);
  assert.deepEqual(fColonLang.keywords, []);
  assert.deepEqual(fColonLang.unknownColonTokens, [':tamil']);

  const fMixedSeq = P.parseWithGrammar('newton seq: KA A I');
  assert.deepEqual(fMixedSeq.keywords, ['newton', 'seq: KA A I']);
  assert.equal(P.removeKeywordFromQuery('newton seq: KA A I', 'seq: KA A I'), 'newton');
  assert.equal(P.removeKeywordFromQuery('newton :ml-nta-chillu', ':ml-nta-chillu'), 'newton');

  const fQuotedLit = P.parseWithGrammar('"zwnj"');
  assert.deepEqual(fQuotedLit.keywords, ['zwnj']);
  assert.deepEqual(fQuotedLit.literalKeywords, ['zwnj']);

  const fQuotedSeq = P.parseWithGrammar('"seq: KA"');
  assert.deepEqual(fQuotedSeq.keywords, ['seq: KA']);
  assert.deepEqual(fQuotedSeq.literalKeywords, ['seq: KA']);

  // `gundert legacy` and mid-token colons remain unaffected
  assert.ok(P.parseWithGrammar('gundert legacy').collections.includes('63'));
  assert.equal(P.getSeqAutocompleteContext('12:30', 5), null);
  assert.equal(P.getSeqAutocompleteContext('https://example.com', 6), null);
  assert.equal(P.getSeqAutocompleteContext('"seq: KA', 8), null);
  assert.equal(P.getSeqAutocompleteContext('":nt', 4), null);

  // `:nt` preset filtering and `:legacy` alias filtering
  const ntCtx = P.getSeqAutocompleteContext(':nt', 3);
  assert.equal(ntCtx.mode, 'preset');
  assert.deepEqual(
    P.getSeqSuggestions(ntCtx).map((x) => x.insert),
    [':ml-nta-chillu', ':ml-nta-na', ':ml-nte-visual']
  );
  const legCtx = P.getSeqAutocompleteContext('newton :legacy', 14);
  assert.equal(P.getSeqSuggestions(legCtx)[0].insert, ':ml-zwj-chillu');

  // Immediate autocomplete on `SIGN` without a trailing space (CLDR SEQ Demo ordering)
  const signCtx = P.getSeqAutocompleteContext('seq: SIGN', 9);
  assert.equal(signCtx.mode, 'seq');
  const signTokens = P.getSeqSuggestions(signCtx).map((x) => x.insert);
  assert.ok(signTokens.includes('SIGN_I'));
  assert.ok(signTokens.includes('SIGN_AA'));
  assert.equal(signTokens[0], 'SIGN_I');

  // Script-prefix suggestion right after `seq:` with no space
  const devaCtx = P.getSeqAutocompleteContext('seq:de', 6);
  assert.equal(P.getSeqSuggestions(devaCtx)[0].kind, 'script');
  assert.equal(P.getSeqSuggestions(devaCtx)[0].insert, 'deva: ');

  // Tightened 6-base `legacyChillu` needle & disabled Pass-3 phonetic fallback on `seq:`
  const pages = [
    { canvas: 1, pageId: 'p1', text: 'ന\u0d4d\u200d പ\u0d4d\u200d virama ക്ര' },
  ];
  assert.equal(P.searchOcrBookPages(pages, ':ml-zwj-chillu').totalHits, 1);
  assert.equal(P.searchOcrBookPages(pages, 'seq: KA VIRAMA RA').totalHits, 1);
  assert.equal(P.searchOcrBookPages(pages, 'seq: NOPE').totalHits, 0);
  const noPhon = P.findOcrLineMatchRanges([{ id: 'l1', text: 'virama sample' }], 'seq: KA VIRAMA PA');
  assert.equal(noPhon.hitCount, 0);
  const chilluRanges = P.findOcrLineMatchRanges([{ id: 'l1', text: 'ന\u0d4d\u200d പ\u0d4d\u200d' }], ':ml-zwj-chillu');
  assert.deepEqual(chilluRanges.byLineId.get('l1'), [[0, 3]]);
  const quotedFind = P.findOcrLineMatchRanges([{ id: 'l1', text: 'contains zwnj word' }], '"zwnj"');
  assert.equal(quotedFind.hitCount, 1);
  assert.equal(P.isExactSeqQuery('"zwnj"'), false);
  assert.equal(P.isExactSeqQuery('seq: KA'), true);

  // `isSeqPreservedByIndex`: unfolded sequences run normally; folded/invisible ones fail closed
  assert.equal(P.isSeqPreservedByIndex('\u0d15\u0d4d\u0d15'), true); // ക്ക
  assert.equal(P.isSeqPreservedByIndex('\u0d15\u0d4d\u0d30'), true); // ക്ര
  assert.equal(P.isSeqPreservedByIndex('\u0915\u094d\u0930'), true); // क्र
  assert.equal(P.isSeqPreservedByIndex('\u0b95\u0bbe'), true); // கா
  assert.equal(P.isSeqPreservedByIndex('\u200c'), false);
  assert.equal(P.isSeqPreservedByIndex('\u0d28\u0d4d\u200d'), false); // ന് + ZWJ
  assert.equal(P.isSeqPreservedByIndex('\u0d24\u0d7b\u0d4d\u0d31\u0d46'), false); // തൻ്റെ
  assert.equal(P.isSeqPreservedByIndex('\u0d24\u0d7b\u0d46\u0d31'), false); // തൻെറ
  assert.equal(P.isSeqPreservedByIndex('\u0d2e\u0d3e\u0d4e'), false); // മാൎ
  assert.equal(P.isSeqPreservedByIndex('\u0d15\u0d57'), false); // കൗ (normalized to ക + െ + ൗ)
  assert.equal(P.isSeqPreservedByIndex(' '), false);
  assert.equal(P.isSeqPreservedByIndex('\u00a0'), false);
  assert.equal(P.isSeqPreservedByIndex('\u0d15  \u0d30'), false);

  // Extended 8-color text serialization & parsing; legacy v4 binary clamps extended colors safely
  const allColors = ['r', 's', 't', 'k', 'g', 'b', 'p', 'm'];
  const sampleAnns = allColors.map((c, i) => ({
    page: 1,
    type: i % 2 === 0 ? 'b' : 't',
    x1: 100 + i * 20,
    y1: 100,
    x2: 200 + i * 20,
    y2: 200,
    color: c,
    text: i % 2 === 1 ? `n${i}` : undefined,
  }));
  const parsed8 = P.parseAnnotations(P.serializeAnnotations(sampleAnns));
  assert.deepEqual(
    parsed8.map((a) => a.color),
    allColors
  );
  const v4Clamped = P.decodeDocPermalink(
    P.encodeDocPermalink({ itemId: 833, mode: 'iiif', page: 1, annotations: [{ page: 1, type: 'b', x1: 10, y1: 10, x2: 200, y2: 200, color: 'p' }] })
  );
  assert.equal(v4Clamped.annotations[0].color, 'r');

  // Syriac / Suriyani & Garshuni Malayalam script/language detection and SRITE OCR source classification
  assert.deepEqual(P.parseWithGrammar('garshuni manuscripts').scripts, ['garshuni']);
  assert.deepEqual(P.parseWithGrammar('karshoni').scripts, ['garshuni']);
  assert.deepEqual(P.parseWithGrammar('gharsoni malayalam').scripts, ['garshuni']);
  assert.deepEqual(P.parseWithGrammar('suriyani script').scripts, ['syr']);
  assert.deepEqual(P.parseWithGrammar('suriyani books').languages, ['syr']);
  assert.deepEqual(P.parseWithGrammar('സുറിയാനി').languages, ['syr']);
  assert.deepEqual(P.parseWithGrammar('non-syriac').excludeLanguages, ['syr']);
  const garshuniItem = { title: 'Tharisappally Copper Plates: 1601 Garshuni Malayalam (Karshon) Transcript', altTitle: '' };
  const detectedSc = P.detectItemScriptKeys(garshuniItem);
  assert.ok(detectedSc.includes('garshuni') && detectedSc.includes('syr'));
  // Malayalam/English books mentioning "Suriyani" or "Syriac" in titles must NOT auto-tag Syriac script
  assert.ok(!P.detectItemScriptKeys({ title: 'സുറിയാനി സഭാ മാസിക', lang: 'ml', langs: ['ml'] }).includes('syr'));
  assert.ok(!P.detectItemScriptKeys({ title: '1870 Malankara Suriyani canon', lang: 'en', langs: ['en'] }).includes('syr'));
  // Genuine Syriac-language manuscripts (`lang: 'syr'`) DO tag Syriac script
  assert.ok(P.detectItemScriptKeys({ title: 'Sthathicon of Kadavil Paulose Mar Athanasius (1877)', lang: 'syr', langs: ['syr'] }).includes('syr'));
  const sriteItem = { source: 'srite', type: 'manuscript', ocr: { c: 6, p: 6, s: ['ml', 'en'], e: ['srite'] } };
  assert.equal(P.isOcrSuppressedForItem(sriteItem), false);
  assert.equal(P.hasCuratedOcr(sriteItem), true);
  assert.ok(P.classifyCopyOcrSources(sriteItem).includes('srite'));

  // Page count bucket classification & 3-state filtering
  assert.equal(P.getItemPageBucket({ pageCount: null }), 'unknown');
  assert.equal(P.getItemPageBucket({ pageCount: 0 }), 'unknown');
  assert.equal(P.getItemPageBucket({ pageCount: 7 }), '1-10');
  assert.equal(P.getItemPageBucket({ pageCount: 50 }), '11-50');
  assert.equal(P.getItemPageBucket({ pageCount: 120 }), '51-150');
  assert.equal(P.getItemPageBucket({ pageCount: 250 }), '151-300');
  assert.equal(P.getItemPageBucket({ pageCount: 450 }), '301-500');
  assert.equal(P.getItemPageBucket({ pageCount: 820 }), '501+');
  assert.equal(P.matchesPageBucketFilter({ pageCount: 42 }, ['11-50'], []), true);
  assert.equal(P.matchesPageBucketFilter({ pageCount: 42 }, ['51-150'], []), false);
  assert.equal(P.matchesPageBucketFilter({ pageCount: null }, [], ['unknown']), false);
  assert.equal(P.matchesPageBucketFilter({ pageCount: 42 }, [], ['unknown']), true);
}

console.log(`All ${cases.length + 459} parser, phonetic, coalescing, title-cleanup, highlight, permalink, OCR, relevance, OCR-facet, error-diagnostics, pinch-zoom, garbled-OCR, prefetch, script-filter, scan-quality, holding-library, Unicode, sequence-search, and annotation-color assertions passed!`);
