/**
 * @fileoverview Multi-script Font Manager & Non-Occluding Font Picker Popover
 * for Archive Annotator.
 *
 * Adapts the verified font catalog and FontFace/CSS2 loader from Mozhi 2
 * (cibu/varamozhi), plus per-script Google Fonts lists for Tamil, Kannada,
 * Devanagari, and Telugu. Reuses canonical WOFF2 fonts directly from
 * cibu.github.io/sulekha (Sulekha) and cibu.github.io/varamozhi without
 * duplicating binary font assets into this repository.
 *
 * Exposes `window.ArchiveFontPicker` in browsers and `module.exports` in Node.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.ArchiveFontPicker = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const LS_ACTIVE_FONTS = 'aa_fonts_v1';
  const LS_CUSTOM_FONTS = 'aa_custom_fonts_v1';
  const HOVER_PREVIEW_DEBOUNCE_MS = 140;

  // ക്ക ന്ത ത്ത ണ്ട ങ്ക: conjuncts ligated by every healthy Malayalam font in both
  // orthographies. Used to detect fonts (such as Baloo Chettan 2 v1.700) whose
  // `mlm2/MAL` language system omits `akhn` conjunct lookups when `lang="ml"`.
  const LANGSYS_PROBE_TEXT = '\u0D15\u0D4D\u0D15\u0D28\u0D4D\u0D24\u0D24\u0D4D\u0D24\u0D23\u0D4D\u0D1F\u0D19\u0D4D\u0D15';
  const LANGSYS_FIX_CLASS = 'ml-langsys-default';

  const RIT_CDN = 'https://cdn.jsdelivr.net/npm/malayalam-fonts@1.0.8/fonts/';
  const KALK_CDN = 'https://raw.githubusercontent.com/Dexters-Hub/kalkandam/18d47274f6b7/fonts/web/';
  const SMC_CDN = 'https://smc.org.in/downloads/fonts/';
  const BAILEY_CDN = 'https://cdn.jsdelivr.net/gh/cibu/bailey@cccfa46931d0/fonts/ttf/Bailey.ttf';
  const BAILEY_RAW = 'https://raw.githubusercontent.com/cibu/bailey/master/fonts/ttf/Bailey.ttf';
  const SULEKHA_BASE = 'https://cibu.github.io/sulekha/fonts/';
  const SULEKHA_JSDELIVR_BASE = 'https://cdn.jsdelivr.net/gh/cibu/sulekha@main/fonts/';
  const VARAMOZHI_PAGES = 'https://cibu.github.io/varamozhi/fonts/';
  const VARAMOZHI_JSDELIVR = 'https://cdn.jsdelivr.net/gh/cibu/varamozhi@main/fonts/';
  const ANNOTATOR_FONTS_PAGES = 'https://cibu.github.io/archive-annotator/fonts/';
  const ANNOTATOR_FONTS_JSDELIVR = 'https://cdn.jsdelivr.net/gh/cibu/archive-annotator@main/fonts/';
  const GF_BASE = 'https://fonts.googleapis.com/css2?family=';

  const G_OPEN = 'Open & Independent';
  const G_RIT = 'Rachana Institute (RIT)';
  const G_SMC = 'SMC (Swathanthra Malayalam)';
  const G_SERIF = 'Editorial Serif';
  const G_SANS = 'Clean Sans';
  const G_MONO = 'Editorial Mono';
  const TR = 'traditional';
  const RF = 'reformed';

  const INDIC_FALLBACK_TAIL =
    "var(--ml-font-family), var(--kn-font-family), var(--ta-font-family), var(--deva-font-family), var(--te-font-family), 'Noto Sans Syriac', 'Noto Serif Hebrew', Georgia, 'Times New Roman', serif";

  const SCRIPTS = Object.freeze({
    ml: Object.freeze({
      key: 'ml',
      label: 'Malayalam',
      cssVar: '--ml-font-family',
      fallback: "'Noto Serif Malayalam', 'Malayalam MN', 'Rachana'",
      defaultId: 'wf-noto-serif-malayalam',
      sample: 'മലയാളം',
      re: /[\u0D00-\u0D7F]/g,
      placeholder: 'e.g. Manjari or https://…/Font.woff2',
    }),
    ta: Object.freeze({
      key: 'ta',
      label: 'Tamil',
      cssVar: '--ta-font-family',
      fallback: "'Noto Serif Tamil'",
      defaultId: 'ta-noto-serif',
      sample: 'தமிழ்',
      re: /[\u0B80-\u0BFF]/g,
      placeholder: 'e.g. Catamaran or https://…/Font.woff2',
    }),
    kn: Object.freeze({
      key: 'kn',
      label: 'Kannada',
      cssVar: '--kn-font-family',
      fallback: "'Noto Serif Kannada'",
      defaultId: 'kn-noto-serif',
      sample: 'ಕನ್ನಡ',
      re: /[\u0C80-\u0CFF]/g,
      placeholder: 'e.g. Anek Kannada or https://…/Font.woff2',
    }),
    deva: Object.freeze({
      key: 'deva',
      label: 'Devanagari',
      cssVar: '--deva-font-family',
      fallback: "'Noto Serif Devanagari'",
      defaultId: 'deva-noto-serif',
      sample: 'देवनागरी',
      re: /[\u0900-\u097F]/g,
      placeholder: 'e.g. Shobhika or https://…/Font.woff2',
    }),
    te: Object.freeze({
      key: 'te',
      label: 'Telugu',
      cssVar: '--te-font-family',
      fallback: "'Noto Serif Telugu'",
      defaultId: 'te-noto-serif',
      sample: 'తెలుగు',
      re: /[\u0C00-\u0C7F]/g,
      placeholder: 'e.g. Ramabhadra or https://…/Font.woff2',
    }),
    latin: Object.freeze({
      key: 'latin',
      label: 'Latin',
      cssVar: '--ocr-latin-font',
      fallback: 'Georgia',
      defaultId: 'latin:georgia',
      sample: 'Abc 123',
      re: /[A-Za-z]/g,
      placeholder: 'e.g. Gentium Plus or https://…/Font.woff2',
    }),
  });

  const INDIC_KEYS = ['ml', 'ta', 'kn', 'deva', 'te'];
  const LANG_TO_SCRIPT = {
    ml: 'ml',
    ta: 'ta',
    kn: 'kn',
    tcy: 'kn',
    sa: 'deva',
    hi: 'deva',
    mr: 'deva',
    te: 'te',
  };

  function mkDirect(id, name, cssFamily, group, tag, ortho, base, faceTuples, fallbackUrls, family, variant) {
    const rec = {
      id,
      name,
      cssFamily: cssFamily || name,
      group,
      tag,
      ortho: ortho || TR,
      script: 'ml',
      loadMethod: 'direct',
      faces: faceTuples.map((t) => ({
        weight: t[0],
        style: t[1],
        url: /^(?:https?:\/\/|\.?\/)/.test(t[2]) ? t[2] : base + t[2],
      })),
      fallbackUrls: fallbackUrls || null,
    };
    if (family) rec.family = family;
    if (variant) rec.variant = variant;
    return Object.freeze(rec);
  }

  function mkHosted(id, name, cssFamily, tag, ortho, fileName, family, variant) {
    return mkDirect(
      id,
      name,
      cssFamily || name,
      G_OPEN,
      tag,
      ortho,
      '',
      [['400', 'normal', VARAMOZHI_PAGES + fileName]],
      [VARAMOZHI_JSDELIVR + fileName],
      family,
      variant
    );
  }

  function mkWeb(id, name, group, tag, script, css2Spec, preloaded) {
    const encoded = css2Spec || encodeURIComponent(name).replace(/%20/g, '+');
    return Object.freeze({
      id,
      name,
      cssFamily: name,
      group,
      tag,
      script,
      loadMethod: 'web',
      css2Url: /^https?:\/\//.test(encoded) ? encoded : GF_BASE + encoded + '&display=swap',
      preloaded: Boolean(preloaded),
    });
  }

  const NILA_ENTRIES = [];
  for (const num of ['01', '02', '03', '04', '05', '06', '07']) {
    NILA_ENTRIES.push(
      mkHosted(
        `cdit-nila-${num}-new`,
        `Nila ${num} New Lipi`,
        `ML-NILA${num}_NewLipi`,
        'New Lipi',
        RF,
        `Nila-${num}-New.woff2`,
        'Nila (C-DIT)',
        `${num} · New Lipi`
      )
    );
  }
  for (const num of ['01', '02', '03', '04', '05', '06', '07']) {
    NILA_ENTRIES.push(
      mkHosted(
        `cdit-nila-${num}-old`,
        `Nila ${num} Old Lipi`,
        `ML-NILA${num}`,
        'Old Lipi',
        TR,
        `Nila-${num}-Old.woff2`,
        'Nila (C-DIT)',
        `${num} · Old Lipi`
      )
    );
  }

  const CATALOGS = Object.freeze({
    ml: Object.freeze([
      // Open & Independent (default Noto Serif + Sulekha right at top)
      mkWeb('wf-noto-serif-malayalam', 'Noto Serif Malayalam', G_OPEN, 'Default', 'ml', 'Noto+Serif+Malayalam:wght@100..900', true),
      mkDirect(
        'other-sulekha',
        'Sulekha',
        'Sulekha',
        G_OPEN,
        'Lipi 22',
        TR,
        '',
        [['400', 'normal', SULEKHA_BASE + 'Sulekha.woff2']],
        [SULEKHA_JSDELIVR_BASE + 'Sulekha.woff2', VARAMOZHI_PAGES + 'Sulekha.woff2']
      ),
      mkDirect(
        'other-sulekha-2022',
        'Sulekha 2022',
        'Sulekha 2022',
        G_OPEN,
        '2022 Reform',
        RF,
        '',
        [['400', 'normal', SULEKHA_BASE + 'Sulekha2022.woff2']],
        [SULEKHA_JSDELIVR_BASE + 'Sulekha2022.woff2', VARAMOZHI_PAGES + 'Sulekha2022.woff2']
      ),
      mkDirect(
        'other-sulekha-1971',
        'Sulekha 1971',
        'Sulekha 1971',
        G_OPEN,
        '1971 Reform',
        RF,
        '',
        [['400', 'normal', SULEKHA_BASE + 'Sulekha1971.woff2']],
        [SULEKHA_JSDELIVR_BASE + 'Sulekha1971.woff2', VARAMOZHI_PAGES + 'Sulekha1971.woff2']
      ),
      mkDirect(
        'other-strict-manjari',
        'Manjari Strict',
        'Manjari Strict',
        G_OPEN,
        'Strict Unicode',
        RF,
        ANNOTATOR_FONTS_PAGES,
        [
          ['400', 'normal', 'StrictManjari-Regular.woff2'],
          ['700', 'normal', 'StrictManjari-Bold.woff2'],
          ['100', 'normal', 'StrictManjari-Thin.woff2'],
        ],
        [ANNOTATOR_FONTS_JSDELIVR + 'StrictManjari-Regular.woff2']
      ),
      mkDirect('other-bailey', 'Bailey', 0, G_OPEN, 'Revival Serif', TR, '', [['400', 'normal', BAILEY_CDN]], [BAILEY_RAW]),
      mkWeb('wf-noto-sans-malayalam', 'Noto Sans Malayalam', G_OPEN, 'Sans', 'ml', 'Noto+Sans+Malayalam:wght@100..900', false),
      mkDirect('other-noto-sans-malayalam-ui', 'Noto Sans Malayalam UI', 0, G_OPEN, 'UI Sans', RF, KALK_CDN, [
        ['400', 'normal', 'unicode-notosansmalayalamui-regular.woff2'],
        ['700', 'normal', 'unicode-notosansmalayalamui-bold.woff2'],
      ]),
      mkWeb('wf-anek-malayalam', 'Anek Malayalam', G_OPEN, 'Editorial', 'ml', 'Anek+Malayalam:wght@100..800', false),
      mkWeb('wf-baloo-chettan-2', 'Baloo Chettan 2', G_OPEN, 'Display', 'ml', 'Baloo+Chettan+2:wght@400..800', false),
      mkWeb('wf-arima', 'Arima', G_OPEN, 'Display', 'ml', 'Arima:wght@100..700', false),
      mkHosted('cdit-mandaram', 'Mandaram', 'MANDARAM', 'C-DIT', TR, 'Mandaram.woff2'),
      mkHosted('cdit-thumba', 'Thumba', 'THUMBA', 'C-DIT', TR, 'Thumba.woff2'),
      ...NILA_ENTRIES,
      mkHosted('fs-atham', 'Fontspell Atham', 'Fontspell Atham', 'Display', RF, 'Fontspell-Atham.woff2', 'Fontspell Atham', 'Regular'),
      mkHosted('fs-atham-rush', 'Fontspell Atham Rush', 'Fontspell Atham Rush', 'Script', RF, 'Fontspell-Atham-Rush.woff2', 'Fontspell Atham', 'Rush'),
      mkDirect('other-kaumudi', 'Kaumudi', 0, G_OPEN, 'Serif', RF, '', [['400', 'normal', 'https://cdn.jsdelivr.net/gh/rahul-v/Kaumudi@97db81f0f6cb/Kaumudi.ttf']]),
      mkDirect('other-lohit-malayalam', 'Lohit Malayalam', 0, G_OPEN, 'Sans', RF, '', [['400', 'normal', 'https://raw.githubusercontent.com/ONLYOFFICE/core-fonts/7030c6681fb5/lohit-malayalam/Lohit-Malayalam.ttf']]),
      mkDirect('other-samyak-malayalam', 'Samyak Malayalam', 0, G_OPEN, 'Sans', RF, KALK_CDN, [['400', 'normal', 'unicode-samyak-malayalam.woff2']]),

      // Rachana Institute of Typography (RIT)
      mkDirect('rit-rachana', 'RIT Rachana', 0, G_RIT, 'Serif', TR, RIT_CDN, [
        ['400', 'normal', 'RIT-Rachana/RIT-Rachana-Regular.woff2'],
        ['700', 'normal', 'RIT-Rachana/RIT-Rachana-Bold.woff2'],
        ['400', 'italic', 'RIT-Rachana/RIT-Rachana-Italic.woff2'],
        ['700', 'italic', 'RIT-Rachana/RIT-Rachana-BoldItalic.woff2'],
      ]),
      mkDirect('rit-panmana', 'RIT Panmana', 0, G_RIT, 'Serif', TR, RIT_CDN, [['400', 'normal', 'RIT-Panmana/RIT-Panmana-Regular.woff2']]),
      mkDirect('rit-lekha', 'RIT Lekha', 0, G_RIT, 'Serif', TR, RIT_CDN, [['400', 'normal', 'RIT-Lekha/RIT-Lekha.woff2']]),
      mkDirect('rit-meera-new', 'RIT Meera New', 0, G_RIT, 'Sans', TR, RIT_CDN, [['400', 'normal', 'RIT-MeeraNew/RIT-MeeraNew.woff2']]),
      mkDirect('rit-tnjoy', 'RIT TN Joy', 0, G_RIT, 'Sans', TR, RIT_CDN, [
        ['400', 'normal', 'RIT-TNJoy/RIT-tnjoy-regular.woff2'],
        ['700', 'normal', 'RIT-TNJoy/RIT-tnjoy-bold.woff2'],
        ['800', 'normal', 'RIT-TNJoy/RIT-tnjoy-extrabold.woff2'],
      ]),
      mkDirect('rit-ala', 'RIT Ala', 0, G_RIT, 'Display', TR, RIT_CDN, [['400', 'normal', 'RIT-Ala/RIT-Ala.woff2']]),
      mkDirect('rit-bahadur', 'RIT Bahadur', 0, G_RIT, 'Display', TR, KALK_CDN, [
        ['400 700', 'normal', 'unicode-rit-bahadur-bold.woff2'],
        ['400 700', 'italic', 'unicode-rit-bahadur-bolditalic.woff2'],
      ]),
      mkDirect('rit-chingam', 'RIT Chingam', 0, G_RIT, 'Display', TR, RIT_CDN, [['400', 'normal', 'RIT-Chingam/RITChingam.woff2']]),
      mkDirect('rit-indira', 'RIT Indira', 0, G_RIT, 'Display', TR, RIT_CDN, [['400 700', 'normal', 'RIT-Indira/RIT-Indira-Bold.woff2']]),
      mkDirect('rit-karuna', 'RIT Karuna', 0, G_RIT, 'Display', TR, RIT_CDN, [['400 700', 'normal', 'RIT-Karuna/RIT-Karuna-Bold.woff2']]),
      mkDirect('rit-keraleeyam', 'RIT Keraleeyam', 0, G_RIT, 'Display', TR, RIT_CDN, [
        ['400 700', 'normal', 'RIT-Keraleeyam/RIT-Keraleeyam-Bold.woff2'],
        ['400 700', 'italic', 'RIT-Keraleeyam/RIT-Keraleeyam-BoldItalic.woff2'],
      ]),
      mkDirect('rit-keram', 'RIT Keram', 0, G_RIT, 'Display', TR, RIT_CDN, [['400 700', 'normal', 'RIT-Keram/RIT-Keram-Bold.woff2']]),
      mkDirect('rit-sundar', 'RIT Sundar', 0, G_RIT, 'Display', TR, RIT_CDN, [['400', 'normal', 'RIT-Sundar/RIT-Sundar.woff2']]),
      mkDirect('rit-uroob', 'RIT Uroob', 0, G_RIT, 'Display', TR, RIT_CDN, [
        ['400', 'normal', 'RIT-Uroob/RIT-Uroob.woff2'],
        ['400', 'italic', KALK_CDN + 'unicode-rit-uroob-italic.woff2'],
      ]),
      mkDirect('rit-ezhuthu', 'RIT Ezhuthu', 0, G_RIT, 'Handwriting', TR, RIT_CDN, [['400', 'normal', 'RIT-Ezhuthu/RIT-Ezhuthu-Regular.woff2']]),
      mkDirect('rit-kutty', 'RIT Kutty', 0, G_RIT, 'Handwriting', TR, RIT_CDN, [['400 700', 'normal', 'RIT-Kutty/RIT-Kutty-Bold.woff2']]),
      mkDirect('rit-lasya', 'RIT Lasya', 0, G_RIT, 'Handwriting', TR, RIT_CDN, [['400', 'normal', 'RIT-Lasya/RIT-Lasya.woff2']]),
      mkDirect('rit-thaara', 'RIT Thaara', 0, G_RIT, 'Calligraphic', TR, RIT_CDN, [['400', 'normal', 'RIT-Thaara/RIT-Thaara.woff2']]),

      // Swathanthra Malayalam Computing (SMC)
      mkDirect('smc-rachana', 'Rachana (SMC)', 'Rachana', G_SMC, 'Serif', TR, SMC_CDN, [
        ['400', 'normal', 'rachana/Rachana-Regular.woff2'],
        ['700', 'normal', 'rachana/Rachana-Bold.woff2'],
      ]),
      mkDirect('smc-meera', 'Meera', 0, G_SMC, 'Sans', TR, SMC_CDN, [['400', 'normal', 'meera/Meera-Regular.woff2']]),
      mkDirect('smc-anjalioldlipi', 'AnjaliOldLipi', 0, G_SMC, 'Serif', TR, SMC_CDN, [['400', 'normal', 'anjalioldlipi/AnjaliOldLipi-Regular.woff2']]),
      mkDirect('smc-manjari', 'Manjari', 0, G_SMC, 'Rounded', RF, SMC_CDN, [
        ['400', 'normal', 'manjari/Manjari-Regular.woff2'],
        ['700', 'normal', 'manjari/Manjari-Bold.woff2'],
        ['100', 'normal', 'manjari/Manjari-Thin.woff2'],
      ]),
      mkDirect('smc-gayathri', 'Gayathri', 0, G_SMC, 'Light', RF, SMC_CDN, [
        ['400', 'normal', 'gayathri/Gayathri-Regular.woff2'],
        ['700', 'normal', 'gayathri/Gayathri-Bold.woff2'],
        ['100', 'normal', 'gayathri/Gayathri-Thin.woff2'],
      ]),
      mkDirect('smc-chilanka', 'Chilanka', 0, G_SMC, 'Handwriting', RF, SMC_CDN, [['400', 'normal', 'chilanka/Chilanka-Regular.woff2']]),
      mkDirect('smc-malini', 'Malini', 0, G_SMC, 'Sans', RF, SMC_CDN, [['100 900', 'normal', 'malini/Malini-variable.woff2']]),
      mkDirect('smc-nupuram', 'Nupuram', 0, G_SMC, 'Sans', RF, SMC_CDN, [['100 900', 'normal', 'nupuram/Nupuram/webfonts/Nupuram-VF.woff2']], null, 'Nupuram', 'Regular'),
      mkDirect('smc-nupuram-calligraphy', 'Nupuram Calligraphy', 0, G_SMC, 'Calligraphic', RF, SMC_CDN, [['100 900', 'normal', 'nupuram/Nupuram-Calligraphy/webfonts/Nupuram-Calligraphy-VF.woff2']], null, 'Nupuram', 'Calligraphy'),
      mkDirect('smc-nupuram-display', 'Nupuram Display', 0, G_SMC, 'Display', RF, SMC_CDN, [['400', 'normal', 'nupuram/Nupuram-Display/webfonts/Nupuram-Display.woff2']], null, 'Nupuram', 'Display'),
      mkDirect('smc-nupuram-color', 'Nupuram Color', 0, G_SMC, 'Color', RF, SMC_CDN, [['100 900', 'normal', 'nupuram/Nupuram-Color/webfonts/Nupuram-Color.colrv1.woff2']], null, 'Nupuram', 'Color'),
      mkDirect('smc-nupuram-dots', 'Nupuram Dots', 0, G_SMC, 'Educational', RF, SMC_CDN, [['400', 'normal', 'nupuram/Nupuram-Dots/webfonts/Nupuram-Dots.woff2']], null, 'Nupuram', 'Dots'),
      mkDirect('smc-nupuram-arrows-color', 'Nupuram Arrows Color', 0, G_SMC, 'Educational', RF, SMC_CDN, [['100 900', 'normal', 'nupuram/Nupuram-Arrows-Color/webfonts/Nupuram-Arrows-Color.colrv1.woff2']], null, 'Nupuram', 'Arrows Color'),
      mkDirect('smc-cocolata', 'Cocolata', 0, G_SMC, 'Handwriting', RF, SMC_CDN, [['100 900', 'normal', 'cocolata/Cocolata-variable.woff2']]),
      mkDirect('smc-dyuthi', 'Dyuthi', 0, G_SMC, 'Display', TR, SMC_CDN, [['400', 'normal', 'dyuthi/Dyuthi-Regular.woff2']]),
      mkDirect('smc-karumbi', 'Karumbi', 0, G_SMC, 'Handwriting', TR, SMC_CDN, [['400', 'normal', 'karumbi/Karumbi-Regular.woff2']]),
      mkDirect('smc-keraleeyam', 'Keraleeyam (SMC)', 'Keraleeyam', G_SMC, 'Display', TR, SMC_CDN, [['400', 'normal', 'keraleeyam/Keraleeyam-Regular.woff2']]),
      mkDirect('smc-uroob', 'Uroob (SMC)', 'Uroob', G_SMC, 'Display', TR, SMC_CDN, [['400', 'normal', 'uroob/Uroob-Regular.woff2']]),
      mkDirect('smc-raghu', 'RaghuMalayalamSans', 0, G_SMC, 'Sans', RF, SMC_CDN, [['400', 'normal', 'raghumalayalamsans/RaghuMalayalamSans-Regular.woff2']]),
      mkDirect('smc-suruma', 'Suruma', 0, G_SMC, 'Display', TR, SMC_CDN, [['400', 'normal', 'suruma/Suruma.woff2']]),
    ]),
    ta: Object.freeze([
      mkWeb('ta-noto-serif', 'Noto Serif Tamil', 'Tamil Fonts', 'Default', 'ta', 'Noto+Serif+Tamil:wght@400..700', true),
      mkWeb('ta-noto-sans', 'Noto Sans Tamil', 'Tamil Fonts', 'Sans', 'ta', '', false),
      mkWeb('ta-tiro', 'Tiro Tamil', 'Tamil Fonts', 'Serif', 'ta', '', false),
      mkWeb('ta-hind', 'Hind Madurai', 'Tamil Fonts', 'Sans', 'ta', '', false),
    ]),
    kn: Object.freeze([
      mkWeb('kn-noto-serif', 'Noto Serif Kannada', 'Kannada Fonts', 'Default', 'kn', 'Noto+Serif+Kannada:wght@400..700', true),
      mkWeb('kn-noto-sans', 'Noto Sans Kannada', 'Kannada Fonts', 'Sans', 'kn', '', false),
      mkWeb('kn-tiro', 'Tiro Kannada', 'Kannada Fonts', 'Serif', 'kn', '', false),
      mkWeb('kn-hind', 'Hind Mysuru', 'Kannada Fonts', 'Sans', 'kn', '', false),
    ]),
    deva: Object.freeze([
      mkWeb('deva-noto-serif', 'Noto Serif Devanagari', 'Devanagari Fonts', 'Default', 'deva', 'Noto+Serif+Devanagari:wght@400..700', true),
      mkWeb('deva-noto-sans', 'Noto Sans Devanagari', 'Devanagari Fonts', 'Sans', 'deva', '', false),
      mkWeb('deva-tiro-sa', 'Tiro Devanagari Sanskrit', 'Devanagari Fonts', 'Serif', 'deva', '', false),
      mkWeb('deva-tiro-hi', 'Tiro Devanagari Hindi', 'Devanagari Fonts', 'Serif', 'deva', '', false),
      mkWeb('deva-tiro-mr', 'Tiro Devanagari Marathi', 'Devanagari Fonts', 'Serif', 'deva', '', false),
      mkWeb('deva-annapurna', 'Annapurna SIL', 'Devanagari Fonts', 'Serif', 'deva', '', false),
      mkWeb('deva-anek', 'Anek Devanagari', 'Devanagari Fonts', 'Sans', 'deva', '', false),
      mkWeb('deva-eczar', 'Eczar', 'Devanagari Fonts', 'Serif', 'deva', '', false),
      mkWeb('deva-hind', 'Hind', 'Devanagari Fonts', 'Sans', 'deva', '', false),
      mkWeb('deva-mukta', 'Mukta', 'Devanagari Fonts', 'Sans', 'deva', '', false),
      mkWeb('deva-karma', 'Karma', 'Devanagari Fonts', 'Serif', 'deva', '', false),
      mkWeb('deva-martel', 'Martel', 'Devanagari Fonts', 'Serif', 'deva', '', false),
      mkWeb('deva-kalam', 'Kalam', 'Devanagari Fonts', 'Handwriting', 'deva', '', false),
      mkWeb('deva-rozha', 'Rozha One', 'Devanagari Fonts', 'Display', 'deva', '', false),
    ]),
    te: Object.freeze([
      mkWeb('te-noto-serif', 'Noto Serif Telugu', 'Telugu Fonts', 'Default', 'te', 'Noto+Serif+Telugu:wght@400..700', false),
      mkWeb('te-noto-sans', 'Noto Sans Telugu', 'Telugu Fonts', 'Sans', 'te', '', false),
      mkWeb('te-tiro', 'Tiro Telugu', 'Telugu Fonts', 'Serif', 'te', '', false),
      mkWeb('te-hind', 'Hind Guntur', 'Telugu Fonts', 'Sans', 'te', '', false),
    ]),
    latin: Object.freeze([
      Object.freeze({ id: 'latin:georgia', name: 'Georgia', cssFamily: 'Georgia', group: G_SERIF, tag: 'Default', script: 'latin', loadMethod: 'system', preloaded: true }),
      Object.freeze({ id: 'latin:match', name: 'Match script font', cssFamily: '', group: G_SERIF, tag: 'Auto', script: 'latin', loadMethod: 'inherit', preloaded: true }),
      mkWeb('latin:eb-garamond', 'EB Garamond', G_SERIF, 'Serif', 'latin', 'EB+Garamond:ital,wght@0,400..700;1,400..700', false),
      mkWeb('latin:lora', 'Lora', G_SERIF, 'Serif', 'latin', 'Lora:ital,wght@0,400..700;1,400..700', false),
      mkWeb('latin:merriweather', 'Merriweather', G_SERIF, 'Serif', 'latin', 'Merriweather:ital,wght@0,400;0,700;1,400;1,700', false),
      mkWeb('latin:source-serif-4', 'Source Serif 4', G_SERIF, 'Serif', 'latin', 'Source+Serif+4:ital,opsz,wght@0,8..60,400..700;1,8..60,400..700', false),
      mkWeb('latin:crimson-pro', 'Crimson Pro', G_SERIF, 'Serif', 'latin', 'Crimson+Pro:ital,wght@0,400..700;1,400..700', false),
      mkWeb('latin:libre-baskerville', 'Libre Baskerville', G_SERIF, 'Serif', 'latin', 'Libre+Baskerville:ital,wght@0,400;0,700;1,400', false),
      mkWeb('latin:noto-serif', 'Noto Serif', G_SERIF, 'Serif', 'latin', 'Noto+Serif:ital,wght@0,400..700;1,400..700', false),
      mkWeb('latin:noto-sans', 'Noto Sans', G_SANS, 'Sans', 'latin', 'Noto+Sans:ital,wght@0,400..700;1,400..700', false),
      mkWeb('latin:inter', 'Inter', G_SANS, 'Sans', 'latin', 'Inter:ital,opsz,wght@0,14..32,400..700;1,14..32,400..700', false),
      mkWeb('latin:ibm-plex-sans', 'IBM Plex Sans', G_SANS, 'Sans', 'latin', 'IBM+Plex+Sans:ital,wght@0,400;0,600;1,400', false),
      mkWeb('latin:source-sans-3', 'Source Sans 3', G_SANS, 'Sans', 'latin', 'Source+Sans+3:ital,wght@0,400..700;1,400..700', false),
      mkWeb('latin:inconsolata', 'Inconsolata', G_MONO, 'Mono', 'latin', 'Inconsolata:wght@400..700', true),
      mkWeb('latin:jetbrains-mono', 'JetBrains Mono', G_MONO, 'Mono', 'latin', 'JetBrains+Mono:ital,wght@0,400..700;1,400..700', false),
    ]),
  });

  function cleanFamilyToken(name) {
    return String(name || '').replace(/["'\\;{}<>]/g, '').trim();
  }

  /** Rewrites a GitHub `blob` URL into jsDelivr CDN + raw fallback. Rejects non-HTTP(S). */
  function rewriteGitHubFontUrls(rawUrl) {
    const trimmed = String(rawUrl || '').trim();
    if (!/^https?:\/\//i.test(trimmed)) return [];
    const m = /^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+)$/i.exec(trimmed);
    if (m) {
      const path = m[4].split('?')[0];
      return [
        `https://cdn.jsdelivr.net/gh/${m[1]}/${m[2]}@${m[3]}/${path}`,
        `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}/${path}`,
      ];
    }
    return [trimmed];
  }

  function inferFontNameFromUrl(url) {
    const clean = String(url || '').split(/[?#]/)[0];
    const base = clean.slice(clean.lastIndexOf('/') + 1);
    const stem = base.replace(/\.(ttf|otf|woff2?|eot)$/i, '');
    let decoded = stem;
    try {
      decoded = decodeURIComponent(stem);
    } catch (_) {}
    const readable = (decoded || 'Custom Font')
      .replace(/[-_]+/g, ' ')
      .replace(/\b(regular|normal)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    return readable || 'Custom Font';
  }

  function inferFontFormatTag(url) {
    const m = /\.(ttf|otf|woff2|woff)(?:[?#]|$)/i.exec(String(url || ''));
    return m ? m[1].toUpperCase() : 'Font';
  }

  function detectFontInputKind(rawInput) {
    const trimmed = String(rawInput || '').trim();
    if (!trimmed) return 'empty';
    if (/^https?:\/\//i.test(trimmed) || /\.(ttf|otf|woff2|woff)(?:[?#]|$)/i.test(trimmed)) {
      return 'url';
    }
    return 'web';
  }

  function buildWebFontCssUrl(familyName) {
    return GF_BASE + encodeURIComponent(familyName.trim()).replace(/%20/g, '+') + '&display=swap';
  }

  function buildScriptFontValue(scriptKey, fontObj) {
    const meta = SCRIPTS[scriptKey];
    if (!meta) return '';
    if (!fontObj || fontObj.loadMethod === 'inherit' || fontObj.id === meta.defaultId) {
      return meta.fallback;
    }
    const clean = cleanFamilyToken(fontObj.cssFamily || fontObj.name);
    if (!clean) return meta.fallback;
    if (scriptKey === 'latin') {
      return clean === 'Georgia' ? 'Georgia' : `'${clean}'`;
    }
    return `'${clean}', ${meta.fallback}`;
  }

  /**
   * Orders relevant font tabs for the current OCR text, putting the active script
   * first (e.g. `['ml', 'latin']` for Malayalam, `['ml', 'ta', 'latin']` when
   * transliterating Tamil to Malayalam, `['latin', 'ml']` for plain English).
   */
  function detectScriptTabs(text, opts) {
    const info = opts || {};
    if (info.allScripts) {
      const all = [...INDIC_KEYS, 'latin'];
      const hint = LANG_TO_SCRIPT[String(info.itemLang || '').toLowerCase()];
      if (hint && all.includes(hint)) {
        return [hint, ...all.filter((k) => k !== hint)];
      }
      return all;
    }
    const sample = String(text || '');
    const scored = [];
    for (const key of INDIC_KEYS) {
      const matches = sample.match(SCRIPTS[key].re);
      if (matches && matches.length > 0) scored.push({ key, count: matches.length });
    }
    scored.sort((a, b) => b.count - a.count);
    const tabs = scored.map((s) => s.key);

    if (info.translitMode === 'ml') {
      const idx = tabs.indexOf('ml');
      if (idx >= 0) tabs.splice(idx, 1);
      tabs.unshift('ml');
    }

    if (tabs.length === 0) {
      const hint = LANG_TO_SCRIPT[String(info.itemLang || '').toLowerCase()];
      if (hint && info.translitMode !== 'iso') return [hint, 'latin'];
      return ['latin', 'ml'];
    }

    if (info.translitMode === 'iso') {
      return ['latin', ...tabs.filter((k) => k !== 'latin')];
    }
    tabs.push('latin');
    return tabs;
  }

  class FontManager {
    constructor(opts) {
      const cfg = opts || {};
      this.onApply = typeof cfg.onApply === 'function' ? cfg.onApply : null;
      this.loadedIds = new Set();
      for (const key of Object.keys(CATALOGS)) {
        for (const f of CATALOGS[key]) {
          if (f.preloaded) this.loadedIds.add(f.id);
        }
      }
      this.inFlight = new Map();
      this.langSysVerdicts = new Map();
      this.customByScript = this._readJson(LS_CUSTOM_FONTS, {});
      this.activeIds = this._readJson(LS_ACTIVE_FONTS, {});
      this.previewByScript = {};
    }

    _readJson(key, fallback) {
      if (typeof localStorage === 'undefined') return fallback;
      try {
        const raw = localStorage.getItem(key);
        const parsed = raw ? JSON.parse(raw) : null;
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : fallback;
      } catch (_) {
        return fallback;
      }
    }

    _writeJson(key, val) {
      if (typeof localStorage === 'undefined') return;
      try {
        localStorage.setItem(key, JSON.stringify(val));
      } catch (_) {}
    }

    getDefaultFont(scriptKey) {
      const meta = SCRIPTS[scriptKey] || SCRIPTS.ml;
      const list = CATALOGS[meta.key] || [];
      return list.find((f) => f.id === meta.defaultId) || list[0];
    }

    getCustomFonts(scriptKey) {
      const list = this.customByScript[scriptKey];
      return Array.isArray(list) ? list : [];
    }

    getCatalog(scriptKey) {
      return CATALOGS[scriptKey] || [];
    }

    getActiveFont(scriptKey) {
      const savedId = this.activeIds[scriptKey];
      if (!savedId) return this.getDefaultFont(scriptKey);
      const hit =
        this.getCatalog(scriptKey).find((f) => f.id === savedId) ||
        this.getCustomFonts(scriptKey).find((f) => f.id === savedId);
      return hit || this.getDefaultFont(scriptKey);
    }

    isDefault(scriptKey) {
      const meta = SCRIPTS[scriptKey] || SCRIPTS.ml;
      return this.getActiveFont(meta.key).id === meta.defaultId;
    }

    isLoaded(fontId) {
      return this.loadedIds.has(fontId);
    }

    init() {
      const toLoad = [];
      for (const key of Object.keys(SCRIPTS)) {
        const active = this.getActiveFont(key);
        this._applyCss(key, active);
        if (!this.isLoaded(active.id)) toLoad.push(this.ensureFontLoaded(active));
      }
      if (toLoad.length) {
        Promise.allSettled(toLoad).then(() => {
          this._syncLangSysFix();
          this._notify();
        });
      }
    }

    _applyCss(scriptKey, fontObj) {
      if (typeof document === 'undefined' || !document.documentElement) return;
      const rootStyle = document.documentElement.style;
      const meta = SCRIPTS[scriptKey];
      if (!meta) return;
      const eff = fontObj || this.getDefaultFont(scriptKey);

      if (scriptKey === 'latin') {
        if (eff.loadMethod === 'inherit') {
          rootStyle.removeProperty('--ocr-latin-font');
          rootStyle.removeProperty('--ui-body-latin-font');
          rootStyle.removeProperty('--ui-title-latin-font');
          rootStyle.setProperty('--ocr-font-family', INDIC_FALLBACK_TAIL);
          rootStyle.setProperty('--font-body', INDIC_FALLBACK_TAIL);
          rootStyle.setProperty('--font-title', INDIC_FALLBACK_TAIL);
        } else {
          rootStyle.removeProperty('--ocr-font-family');
          rootStyle.removeProperty('--font-body');
          rootStyle.removeProperty('--font-title');
          if (eff.id === meta.defaultId) {
            rootStyle.removeProperty('--ocr-latin-font');
            rootStyle.removeProperty('--ui-body-latin-font');
            rootStyle.removeProperty('--ui-title-latin-font');
          } else {
            const latinVal = buildScriptFontValue('latin', eff);
            rootStyle.setProperty('--ocr-latin-font', latinVal);
            rootStyle.setProperty('--ui-body-latin-font', latinVal);
            rootStyle.setProperty('--ui-title-latin-font', latinVal);
          }
        }
        return;
      }

      if (eff.id === meta.defaultId) {
        rootStyle.removeProperty(meta.cssVar);
      } else {
        rootStyle.setProperty(meta.cssVar, buildScriptFontValue(scriptKey, eff));
      }

      if (scriptKey === 'ml') {
        // Variable Noto Serif Malayalam uses custom weight/size offsets for optical
        // balance; keep single-weight and alternate Malayalam faces at native weight.
        if (eff.id === meta.defaultId) {
          rootStyle.removeProperty('--ml-font-weight');
          rootStyle.removeProperty('--ml-font-weight-dark');
          rootStyle.removeProperty('--ml-translit-size');
        } else {
          rootStyle.setProperty('--ml-font-weight', '400');
          rootStyle.setProperty('--ml-font-weight-dark', '400');
          rootStyle.setProperty('--ml-translit-size', '1em');
        }
        this._syncLangSysFix();
      }
    }

    needsDefaultLangSys(fontObj) {
      if (!fontObj || fontObj.script !== 'ml' || typeof document === 'undefined' || !document.body) {
        return false;
      }
      if (this.langSysVerdicts.has(fontObj.id)) return this.langSysVerdicts.get(fontObj.id);
      const family = cleanFamilyToken(fontObj.cssFamily || fontObj.name);
      const fontSpec = `64px "${family}"`;
      try {
        if (!family || !this.loadedIds.has(fontObj.id) || !document.fonts.check(fontSpec, LANGSYS_PROBE_TEXT)) {
          return false;
        }
      } catch (_) {
        return false;
      }
      const box = document.createElement('div');
      box.setAttribute('aria-hidden', 'true');
      box.style.cssText = `position:absolute;left:-9999px;top:0;visibility:hidden;white-space:nowrap;font:${fontSpec}`;
      const widths = ['ml', 'en'].map((lang) => {
        const line = document.createElement('div');
        line.lang = lang;
        line.style.cssText = 'width:max-content;font-language-override:normal';
        line.textContent = LANGSYS_PROBE_TEXT;
        box.appendChild(line);
        return line;
      });
      document.body.appendChild(box);
      const verdict = widths[0].getBoundingClientRect().width > widths[1].getBoundingClientRect().width + 1;
      box.remove();
      this.langSysVerdicts.set(fontObj.id, verdict);
      return verdict;
    }

    _syncLangSysFix() {
      if (typeof document === 'undefined' || !document.documentElement) return;
      const shownMl = this.previewByScript.ml || this.getActiveFont('ml');
      document.documentElement.classList.toggle(LANGSYS_FIX_CLASS, this.needsDefaultLangSys(shownMl));
    }

    applyPreview(scriptKey, fontObj) {
      this.previewByScript[scriptKey] = fontObj;
      this._applyCss(scriptKey, fontObj);
      this._notify();
    }

    restoreCommitted() {
      const keys = Object.keys(this.previewByScript);
      if (!keys.length) return;
      this.previewByScript = {};
      for (const key of keys) {
        this._applyCss(key, this.getActiveFont(key));
      }
      this._notify();
    }

    async _loadWebCssFont(fontObj) {
      if (typeof document === 'undefined') return;
      const href = fontObj.css2Url || buildWebFontCssUrl(fontObj.name);
      const escapedId = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(fontObj.id) : fontObj.id;
      const existing = document.querySelector(`link[data-aa-font="${escapedId}"]`);
      if (!existing) {
        await new Promise((resolve, reject) => {
          const link = document.createElement('link');
          link.rel = 'stylesheet';
          link.href = href;
          link.setAttribute('data-aa-font', fontObj.id);
          link.onload = resolve;
          link.onerror = () => reject(new Error(`Could not load web font "${fontObj.name}"`));
          document.head.appendChild(link);
        });
      }
      if (document.fonts && typeof document.fonts.load === 'function') {
        const meta = SCRIPTS[fontObj.script] || SCRIPTS.latin;
        const family = cleanFamilyToken(fontObj.cssFamily || fontObj.name);
        await document.fonts.load(`16px "${family}"`, meta.sample);
      }
      this.loadedIds.add(fontObj.id);
    }

    async _loadDirectFaces(fontObj) {
      if (typeof FontFace !== 'function' || typeof document === 'undefined') return;
      const family = cleanFamilyToken(fontObj.cssFamily || fontObj.name);
      const faces =
        fontObj.faces && fontObj.faces.length > 0
          ? fontObj.faces
          : [{ weight: '400', style: 'normal', url: fontObj.url }];
      let loadedCount = 0;
      let lastErr = null;
      await Promise.all(
        faces.map(async (faceSpec, idx) => {
          const urls = [faceSpec.url].concat(idx === 0 && fontObj.fallbackUrls ? fontObj.fallbackUrls : []);
          for (let i = 0; i < urls.length; i++) {
            try {
              const ff = new FontFace(family, `url(${JSON.stringify(urls[i])})`, {
                weight: faceSpec.weight || '400',
                style: faceSpec.style || 'normal',
                display: 'swap',
              });
              const loaded = await ff.load();
              document.fonts.add(loaded);
              loadedCount++;
              return;
            } catch (err) {
              lastErr = err;
            }
          }
        })
      );
      if (loadedCount === 0) {
        throw lastErr || new Error(`Could not load font "${fontObj.name}"`);
      }
      this.loadedIds.add(fontObj.id);
    }

    ensureFontLoaded(fontObj) {
      if (!fontObj || this.loadedIds.has(fontObj.id)) return Promise.resolve();
      if (fontObj.loadMethod === 'inherit' || fontObj.loadMethod === 'system') {
        this.loadedIds.add(fontObj.id);
        return Promise.resolve();
      }
      if (this.inFlight.has(fontObj.id)) return this.inFlight.get(fontObj.id);
      const p =
        fontObj.loadMethod === 'direct' || fontObj.url
          ? this._loadDirectFaces(fontObj)
          : this._loadWebCssFont(fontObj);
      const wrapped = p
        .then(() => {
          this._syncLangSysFix();
        })
        .finally(() => {
          this.inFlight.delete(fontObj.id);
        });
      this.inFlight.set(fontObj.id, wrapped);
      return wrapped;
    }

    async selectFont(scriptKey, fontObj) {
      await this.ensureFontLoaded(fontObj);
      delete this.previewByScript[scriptKey];
      const def = this.getDefaultFont(scriptKey);
      if (fontObj.id === def.id) delete this.activeIds[scriptKey];
      else this.activeIds[scriptKey] = fontObj.id;
      this._writeJson(LS_ACTIVE_FONTS, this.activeIds);
      this._applyCss(scriptKey, fontObj);
      this._notify();
      return fontObj;
    }

    async addAndSelectCustomInput(scriptKey, rawInput) {
      const trimmed = String(rawInput || '').trim();
      const kind = detectFontInputKind(trimmed);
      if (kind === 'empty') throw new Error('Enter a Google Fonts name or a .ttf/.woff2 URL');

      let record;
      if (kind === 'url') {
        const urls = rewriteGitHubFontUrls(trimmed);
        if (!urls.length) throw new Error('Enter a valid http:// or https:// font URL');
        const name = inferFontNameFromUrl(trimmed);
        record = {
          id: `custom:${scriptKey}:url:${trimmed}`,
          name,
          cssFamily: name,
          group: 'Custom Fonts',
          tag: inferFontFormatTag(trimmed),
          script: scriptKey,
          loadMethod: 'direct',
          url: trimmed,
          faces: [{ weight: '400', style: 'normal', url: urls[0] }],
          fallbackUrls: urls.slice(1),
        };
      } else {
        record = {
          id: `custom:${scriptKey}:web:${trimmed.toLowerCase().replace(/\s+/g, '-')}`,
          name: trimmed,
          cssFamily: trimmed,
          group: 'Custom Fonts',
          tag: 'Web Font',
          script: scriptKey,
          loadMethod: 'web',
          css2Url: buildWebFontCssUrl(trimmed),
        };
      }

      await this.ensureFontLoaded(record);
      const list = this.getCustomFonts(scriptKey).slice();
      const prevIdx = list.findIndex((f) => f.id === record.id);
      if (prevIdx >= 0) list.splice(prevIdx, 1);
      list.unshift(record);
      this.customByScript[scriptKey] = list;
      this._writeJson(LS_CUSTOM_FONTS, this.customByScript);
      return this.selectFont(scriptKey, record);
    }

    removeCustomFont(scriptKey, fontId) {
      const list = this.getCustomFonts(scriptKey).slice();
      const idx = list.findIndex((f) => f.id === fontId);
      if (idx === -1) return false;
      list.splice(idx, 1);
      if (list.length) this.customByScript[scriptKey] = list;
      else delete this.customByScript[scriptKey];
      this._writeJson(LS_CUSTOM_FONTS, this.customByScript);
      if (this.activeIds[scriptKey] === fontId) {
        this.selectFont(scriptKey, this.getDefaultFont(scriptKey));
      } else {
        this._notify();
      }
      return true;
    }

    _notify() {
      if (this.onApply) this.onApply();
    }
  }

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function groupFilteredFonts(manager, scriptKey, query) {
    const base = manager.getCatalog(scriptKey);
    const custom = manager.getCustomFonts(scriptKey);
    const all = custom.length ? custom.concat(base) : base.slice();
    const q = String(query || '').trim().toLowerCase();

    const familyTotals = new Map();
    for (const f of all) {
      if (f.family) familyTotals.set(f.family, (familyTotals.get(f.family) || 0) + 1);
    }

    const filtered = q
      ? all.filter(
          (f) =>
            (f.name && f.name.toLowerCase().includes(q)) ||
            (f.family && f.family.toLowerCase().includes(q)) ||
            (f.variant && f.variant.toLowerCase().includes(q)) ||
            (f.group && f.group.toLowerCase().includes(q)) ||
            (f.tag && f.tag.toLowerCase().includes(q)) ||
            (f.ortho && f.ortho.toLowerCase().includes(q))
        )
      : all;

    const groups = [];
    const byName = new Map();
    for (const f of filtered) {
      const gName = f.group || 'Fonts';
      let entry = byName.get(gName);
      if (!entry) {
        entry = { name: gName, items: [] };
        byName.set(gName, entry);
        groups.push(entry);
      }
      entry.items.push(f);
    }
    return { groups, familyTotals, matchCount: filtered.length };
  }

  /**
   * Binds the interactive font picker popover inside the document viewer.
   * Docks left of `resizerEl` on side-by-side desktop layouts so the OCR pane
   * stays completely visible during live hover preview.
   */
  function createFontPickerPopover({
    manager,
    popEl,
    triggerBtn,
    extraTriggers,
    getContext,
    getAnchorRects,
    onToast,
    onBeforeOpen,
    onStateChange,
  }) {
    const triggers = [];
    if (triggerBtn) triggers.push(triggerBtn);
    if (Array.isArray(extraTriggers)) {
      for (const t of extraTriggers) {
        if (t && !triggers.includes(t)) triggers.push(t);
      }
    }
    const homeParent = popEl ? popEl.parentNode : null;
    const homeNextSibling = popEl ? popEl.nextSibling : null;
    let activeTrigger = triggerBtn || null;
    let tabs = ['ml', 'latin'];
    let activeTab = 'ml';
    let searchQuery = '';
    let focusIdx = -1;
    let hoverTimer = null;
    let previewToken = 0;
    const expandedFamilies = new Set();

    const restoreHostParent = () => {
      if (!popEl || !homeParent || popEl.parentNode === homeParent) return;
      if (homeNextSibling && homeNextSibling.parentNode === homeParent) {
        homeParent.insertBefore(popEl, homeNextSibling);
      } else {
        homeParent.appendChild(popEl);
      }
    };

    const isOpen = () => Boolean(popEl && popEl.classList.contains('is-open'));

    const cancelPreview = () => {
      if (hoverTimer) {
        clearTimeout(hoverTimer);
        hoverTimer = null;
      }
      previewToken++;
      manager.restoreCommitted();
    };

    const position = () => {
      if (!isOpen()) return;
      if (window.innerWidth <= 819) {
        popEl.style.left = '';
        popEl.style.top = '';
        popEl.style.width = '';
        popEl.style.maxHeight = '';
        return;
      }
      const { trigRect, resizerRect, sideBySide } = getAnchorRects(activeTrigger);
      const top = Math.max(12, Math.round((trigRect ? trigRect.bottom : 48) + 4));
      const maxHeight = Math.max(260, Math.min(540, window.innerHeight - top - 16));
      let popWidth = 340;
      let left;
      if (sideBySide && resizerRect && resizerRect.left >= 280) {
        popWidth = Math.min(356, Math.max(296, Math.floor(resizerRect.left - 18)));
        left = Math.max(12, Math.round(resizerRect.left - 6 - popWidth));
      } else {
        const rightEdge = trigRect ? trigRect.right : window.innerWidth - 12;
        left = Math.max(12, Math.min(window.innerWidth - popWidth - 12, Math.round(rightEdge - popWidth)));
      }
      popEl.style.left = `${left}px`;
      popEl.style.top = `${top}px`;
      popEl.style.width = `${popWidth}px`;
      popEl.style.maxHeight = `${maxHeight}px`;
    };

    const close = (restoreFocus) => {
      if (!isOpen()) return;
      cancelPreview();
      const prevTrigger = activeTrigger;
      popEl.classList.remove('is-open');
      popEl.setAttribute('aria-hidden', 'true');
      for (const t of triggers) t.setAttribute('aria-expanded', 'false');
      if (prevTrigger && prevTrigger.hasAttribute('aria-expanded')) {
        prevTrigger.setAttribute('aria-expanded', 'false');
      }
      restoreHostParent();
      if (onStateChange) onStateChange(false);
      if (restoreFocus && prevTrigger && prevTrigger.isConnected) prevTrigger.focus();
    };

    const render = () => {
      popEl.textContent = '';
      const meta = SCRIPTS[activeTab] || SCRIPTS.ml;
      const defaultMsg = 'Hover to preview live · Click to apply';

      // Header with script tabs and close button
      const head = el('div', 'font-pop-head');
      const seg = el('div', 'font-script-tabs');
      seg.setAttribute('role', 'tablist');
      seg.setAttribute('aria-label', 'Choose script to change font');
      for (const tabKey of tabs) {
        const tMeta = SCRIPTS[tabKey];
        if (!tMeta) continue;
        const btn = el('button', `font-script-tab${tabKey === activeTab ? ' is-active' : ''}`, tMeta.label);
        btn.type = 'button';
        btn.setAttribute('role', 'tab');
        btn.setAttribute('aria-selected', String(tabKey === activeTab));
        btn.addEventListener('click', () => {
          if (activeTab === tabKey) return;
          cancelPreview();
          activeTab = tabKey;
          searchQuery = '';
          focusIdx = -1;
          render();
          position();
          const s = popEl.querySelector('.font-search-input');
          if (s) s.focus({ preventScroll: true });
        });
        seg.appendChild(btn);
      }
      const closeBtn = el('button', 'doc-adjust-close', '×');
      closeBtn.type = 'button';
      closeBtn.setAttribute('aria-label', 'Close font picker');
      closeBtn.title = 'Close';
      closeBtn.addEventListener('click', () => close(true));
      head.appendChild(seg);
      head.appendChild(closeBtn);
      popEl.appendChild(head);

      // Filter input + preview status ribbon
      const controls = el('div', 'font-pop-controls');
      const searchRow = el('div', 'font-search-row');
      const searchInput = el('input', 'font-search-input');
      searchInput.type = 'search';
      searchInput.autocomplete = 'off';
      searchInput.spellcheck = false;
      searchInput.value = searchQuery;
      searchInput.placeholder = `Filter ${meta.label} fonts…`;
      searchInput.setAttribute('aria-label', searchInput.placeholder);
      const clearBtn = el('button', `font-search-clear${searchQuery ? ' is-visible' : ''}`, '×');
      clearBtn.type = 'button';
      clearBtn.setAttribute('aria-label', 'Clear font filter');
      searchRow.appendChild(searchInput);
      searchRow.appendChild(clearBtn);
      controls.appendChild(searchRow);

      const ribbon = el('div', 'font-preview-ribbon', defaultMsg);
      ribbon.setAttribute('aria-live', 'polite');
      controls.appendChild(ribbon);
      popEl.appendChild(controls);

      const listScroll = el('div', 'font-list-scroll');
      listScroll.setAttribute('role', 'listbox');
      listScroll.setAttribute('aria-label', `${meta.label} fonts`);
      popEl.appendChild(listScroll);

      let visibleRows = [];
      const setRibbon = (text, mode) => {
        ribbon.className = `font-preview-ribbon${mode ? ` ${mode}` : ''}`;
        ribbon.textContent = text;
      };
      const clearHighlights = () => {
        for (const r of visibleRows) r.row.classList.remove('is-previewing');
      };

      const previewRow = (fontObj, rowEl) => {
        clearHighlights();
        rowEl.classList.add('is-previewing');
        if (hoverTimer) {
          clearTimeout(hoverTimer);
          hoverTimer = null;
        }
        const tok = ++previewToken;
        if (manager.isLoaded(fontObj.id) || fontObj.loadMethod === 'inherit' || fontObj.loadMethod === 'system') {
          manager.applyPreview(activeTab, fontObj);
          setRibbon(`Previewing: ${fontObj.name}`, 'is-previewing');
          return;
        }
        hoverTimer = setTimeout(() => {
          hoverTimer = null;
          if (tok !== previewToken || !isOpen()) return;
          rowEl.classList.add('is-loading');
          setRibbon(`Loading ${fontObj.name}…`, 'is-loading');
          manager
            .ensureFontLoaded(fontObj)
            .then(() => {
              rowEl.classList.remove('is-loading');
              if (tok !== previewToken || !isOpen()) return;
              manager.applyPreview(activeTab, fontObj);
              setRibbon(`Previewing: ${fontObj.name}`, 'is-previewing');
            })
            .catch(() => {
              rowEl.classList.remove('is-loading');
              if (tok !== previewToken || !isOpen()) return;
              setRibbon(`Could not load ${fontObj.name}`, 'is-error');
            });
        }, HOVER_PREVIEW_DEBOUNCE_MS);
      };

      const commitRow = async (fontObj, rowEl) => {
        if (hoverTimer) {
          clearTimeout(hoverTimer);
          hoverTimer = null;
        }
        previewToken++;
        rowEl.classList.add('is-loading');
        setRibbon(`Loading ${fontObj.name}…`, 'is-loading');
        try {
          await manager.selectFont(activeTab, fontObj);
          close(true);
          if (onToast) onToast(`Font: ${fontObj.name}`);
        } catch (err) {
          rowEl.classList.remove('is-loading');
          setRibbon((err && err.message) || `Could not load ${fontObj.name}`, 'is-error');
        }
      };

      const buildRow = (fontObj, grpName, isCustomGroup, isChild) => {
        const active = manager.getActiveFont(activeTab);
        const isActive = active.id === fontObj.id;
        const row = el(
          'button',
          `font-option-row${isChild ? ' is-family-child' : ''}${isActive ? ' is-active' : ''}`
        );
        row.type = 'button';
        row.setAttribute('role', 'option');
        row.setAttribute('aria-selected', String(isActive));
        row.dataset.fontId = fontObj.id;

        const left = el('span', 'font-opt-left');
        left.appendChild(el('span', 'font-opt-check', isActive ? '✓' : ''));
        left.appendChild(el('span', 'font-opt-name', isChild && fontObj.variant ? fontObj.variant : fontObj.name));

        const right = el('span', 'font-opt-right');
        right.appendChild(el('span', 'font-opt-state-dot'));
        const tag = fontObj.tag || '';
        const redundant =
          !tag ||
          (isChild && fontObj.variant && fontObj.variant.toLowerCase().includes(tag.toLowerCase())) ||
          grpName.toLowerCase().includes(tag.toLowerCase());
        if (!redundant) right.appendChild(el('span', 'font-tag-pill', tag));

        if (isCustomGroup) {
          const delBtn = el('span', 'font-del-btn', '×');
          delBtn.setAttribute('role', 'button');
          delBtn.setAttribute('aria-label', `Remove ${fontObj.name}`);
          delBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            manager.removeCustomFont(activeTab, fontObj.id);
            render();
          });
          right.appendChild(delBtn);
        }

        row.appendChild(left);
        row.appendChild(right);

        const idx = visibleRows.length;
        row.addEventListener('pointerenter', () => {
          focusIdx = idx;
          previewRow(fontObj, row);
        });
        row.addEventListener('focus', () => {
          focusIdx = idx;
          previewRow(fontObj, row);
        });
        row.addEventListener('click', () => commitRow(fontObj, row));
        visibleRows.push({ kind: 'font', fontObj, row });
        return row;
      };

      const renderRows = () => {
        listScroll.textContent = '';
        visibleRows = [];
        focusIdx = -1;
        const active = manager.getActiveFont(activeTab);
        const isSearching = Boolean(searchQuery.trim());
        const { groups, familyTotals, matchCount } = groupFilteredFonts(manager, activeTab, searchQuery);

        if (matchCount === 0) {
          listScroll.appendChild(
            el('div', 'font-empty-state', 'No matching fonts. Add a Google Fonts name or .ttf/.woff2 URL below.')
          );
          return;
        }

        const frag = document.createDocumentFragment();
        const showGroupHeaders = groups.length > 1;
        for (const grp of groups) {
          if (showGroupHeaders) {
            const grpLabel = el('div', 'font-group-label');
            grpLabel.appendChild(el('span', '', grp.name));
            grpLabel.appendChild(el('span', 'font-group-count', String(grp.items.length)));
            frag.appendChild(grpLabel);
          }
          const isCustomGroup = grp.name === 'Custom Fonts';
          const entries = [];
          const buckets = new Map();
          for (const fontObj of grp.items) {
            if (fontObj.family && (familyTotals.get(fontObj.family) || 0) >= 2) {
              let bucket = buckets.get(fontObj.family);
              if (!bucket) {
                bucket = { kind: 'family', family: fontObj.family, items: [] };
                buckets.set(fontObj.family, bucket);
                entries.push(bucket);
              }
              bucket.items.push(fontObj);
            } else {
              entries.push({ kind: 'single', fontObj });
            }
          }
          for (const entry of entries) {
            if (entry.kind === 'single') {
              frag.appendChild(buildRow(entry.fontObj, grp.name, isCustomGroup, false));
              continue;
            }
            const familyKey = `${activeTab}:${entry.family}`;
            const isExpanded = isSearching || expandedFamilies.has(familyKey);
            const activeChild = entry.items.find((c) => c.id === active.id) || null;
            const famRow = el(
              'button',
              `font-family-row${isExpanded ? ' is-expanded' : ''}${activeChild ? ' has-active' : ''}`
            );
            famRow.type = 'button';
            famRow.setAttribute('aria-expanded', String(isExpanded));
            const left = el('span', 'font-opt-left');
            left.appendChild(el('span', 'font-family-chevron', '▸'));
            left.appendChild(el('span', 'font-opt-name', entry.family));
            if (activeChild && !isExpanded) {
              left.appendChild(el('span', 'font-family-active-sub', `· ${activeChild.variant || activeChild.name}`));
            }
            const right = el('span', 'font-opt-right');
            right.appendChild(el('span', 'font-family-count', `${entry.items.length} styles`));
            famRow.appendChild(left);
            famRow.appendChild(right);
            const famIdx = visibleRows.length;
            famRow.addEventListener('pointerenter', () => {
              focusIdx = famIdx;
            });
            famRow.addEventListener('click', () => {
              const prevScroll = listScroll.scrollTop;
              cancelPreview();
              setRibbon(defaultMsg, '');
              if (expandedFamilies.has(familyKey)) expandedFamilies.delete(familyKey);
              else expandedFamilies.add(familyKey);
              renderRows();
              listScroll.scrollTop = prevScroll;
            });
            visibleRows.push({ kind: 'family', familyKey, isExpanded, row: famRow });
            frag.appendChild(famRow);
            if (isExpanded) {
              for (const child of entry.items) {
                frag.appendChild(buildRow(child, grp.name, isCustomGroup, true));
              }
            }
          }
        }
        listScroll.appendChild(frag);
      };

      listScroll.addEventListener('mouseleave', () => {
        cancelPreview();
        clearHighlights();
        setRibbon(defaultMsg, '');
      });
      searchInput.addEventListener('input', () => {
        searchQuery = searchInput.value;
        clearBtn.classList.toggle('is-visible', Boolean(searchQuery));
        renderRows();
      });
      clearBtn.addEventListener('click', () => {
        searchQuery = '';
        searchInput.value = '';
        clearBtn.classList.remove('is-visible');
        renderRows();
        searchInput.focus();
      });

      popEl.onkeydown = (evt) => {
        if (evt.target && evt.target.classList.contains('font-custom-input')) return;
        if (evt.key === 'ArrowDown' || evt.key === 'ArrowUp') {
          if (!visibleRows.length) return;
          evt.preventDefault();
          const step = evt.key === 'ArrowDown' ? 1 : -1;
          focusIdx =
            focusIdx < 0
              ? step > 0
                ? 0
                : visibleRows.length - 1
              : (focusIdx + step + visibleRows.length) % visibleRows.length;
          const target = visibleRows[focusIdx];
          target.row.scrollIntoView({ block: 'nearest' });
          if (target.kind === 'font') previewRow(target.fontObj, target.row);
          else {
            clearHighlights();
            target.row.focus({ preventScroll: true });
          }
        } else if (evt.key === 'ArrowRight' || evt.key === 'ArrowLeft') {
          const target = focusIdx >= 0 ? visibleRows[focusIdx] : null;
          if (target && target.kind === 'family') {
            if ((evt.key === 'ArrowRight' && !target.isExpanded) || (evt.key === 'ArrowLeft' && target.isExpanded)) {
              evt.preventDefault();
              target.row.click();
            }
          }
        } else if (evt.key === 'Enter' && focusIdx >= 0 && visibleRows[focusIdx]) {
          evt.preventDefault();
          visibleRows[focusIdx].row.click();
        }
      };

      renderRows();

      // Collapsible custom Google Font name or direct .ttf/.woff2 URL form
      const addBox = el('div', 'font-add-box');
      const addDetails = el('details', 'font-add-details');
      addDetails.appendChild(el('summary', '', '+ Add custom font URL…'));
      const form = document.createElement('form');
      const inputRow = el('div', 'font-add-row');
      const input = el('input', 'font-custom-input');
      input.type = 'text';
      input.placeholder = meta.placeholder;
      input.setAttribute('aria-label', 'Google Fonts name or .ttf/.woff2 URL');
      const loadBtn = el('button', 'doc-tool-btn is-active', 'Load');
      loadBtn.type = 'submit';
      inputRow.appendChild(input);
      inputRow.appendChild(loadBtn);
      const statusEl = el('div', 'font-add-status');
      statusEl.setAttribute('aria-live', 'polite');
      form.appendChild(inputRow);
      form.appendChild(statusEl);
      form.addEventListener('submit', async (evt) => {
        evt.preventDefault();
        const val = input.value.trim();
        if (!val) return;
        loadBtn.disabled = true;
        statusEl.className = 'font-add-status';
        statusEl.textContent = `Loading "${val}"…`;
        try {
          const loaded = await manager.addAndSelectCustomInput(activeTab, val);
          input.value = '';
          render();
          if (onToast) onToast(`Font: ${loaded.name}`);
        } catch (err) {
          statusEl.className = 'font-add-status is-error';
          statusEl.textContent = (err && err.message) || 'Could not load font';
        } finally {
          loadBtn.disabled = false;
        }
      });
      addDetails.appendChild(form);
      addBox.appendChild(addDetails);
      popEl.appendChild(addBox);
    };

    const open = (anchorBtn) => {
      if (onBeforeOpen) onBeforeOpen();
      activeTrigger = anchorBtn || triggerBtn || null;
      const fsEl = document.fullscreenElement;
      if (fsEl && popEl.parentNode !== fsEl) {
        fsEl.appendChild(popEl);
      } else if (!fsEl) {
        restoreHostParent();
      }
      const ctx = getContext ? getContext() : {};
      tabs = detectScriptTabs(ctx.text, ctx);
      activeTab = tabs[0] || 'ml';
      searchQuery = '';
      focusIdx = -1;
      render();
      popEl.classList.add('is-open');
      popEl.setAttribute('aria-hidden', 'false');
      for (const t of triggers) t.setAttribute('aria-expanded', String(t === activeTrigger));
      if (activeTrigger && activeTrigger.hasAttribute('aria-expanded')) {
        activeTrigger.setAttribute('aria-expanded', 'true');
      }
      position();
      if (onStateChange) onStateChange(true);
      const s = popEl.querySelector('.font-search-input');
      if (s) s.focus({ preventScroll: true });
    };

    const toggle = (anchorBtn) => {
      const targetBtn = anchorBtn || triggerBtn || null;
      if (isOpen() && (!targetBtn || targetBtn === activeTrigger)) close(true);
      else open(targetBtn);
    };

    const triggerHandlers = triggers.map((btn) => {
      const handler = (e) => {
        e.stopPropagation();
        toggle(btn);
      };
      btn.addEventListener('click', handler);
      return { btn, handler };
    });
    const onOutsidePointerDown = (e) => {
      if (!isOpen()) return;
      const target = e.target;
      if (popEl.contains(target)) return;
      if (triggers.some((t) => t.contains(target))) return;
      if (activeTrigger && activeTrigger.contains(target)) return;
      close(false);
    };
    const onFsChange = () => {
      if (isOpen()) close(false);
      else restoreHostParent();
    };

    document.addEventListener('pointerdown', onOutsidePointerDown, true);
    document.addEventListener('fullscreenchange', onFsChange);
    window.addEventListener('resize', position);

    return {
      isOpen,
      open,
      toggle,
      close,
      position,
      destroy: () => {
        close(false);
        for (const { btn, handler } of triggerHandlers) {
          btn.removeEventListener('click', handler);
        }
        document.removeEventListener('pointerdown', onOutsidePointerDown, true);
        document.removeEventListener('fullscreenchange', onFsChange);
        window.removeEventListener('resize', position);
        restoreHostParent();
      },
    };
  }

  return {
    SCRIPTS,
    CATALOGS,
    LANGSYS_FIX_CLASS,
    rewriteGitHubFontUrls,
    inferFontNameFromUrl,
    inferFontFormatTag,
    detectFontInputKind,
    buildWebFontCssUrl,
    buildScriptFontValue,
    detectScriptTabs,
    FontManager,
    createFontPickerPopover,
  };
});
