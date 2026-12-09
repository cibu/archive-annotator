/**
 * Scan display adjustments for the document viewer.
 *
 * Turns the ten "Adjust scan" sliders (exposure, highlights, shadows, whites,
 * contrast, clarity, sharpening, clean paper, dehaze, vibrance) into a short chain of SVG filter
 * primitives. Every step is plain, repeatable image maths (blur, subtract,
 * tone curve): nothing here invents or redraws letter shapes.
 *
 * Example: the default look (sharpening 45, contrast 22) on a scan shown at its
 * own resolution becomes two primitives:
 *   <feConvolveMatrix kernelMatrix="0 -0.45 0 -0.45 2.8 -0.45 0 -0.45 0" .../>
 *   <feColorMatrix values="1.22 0 0 0 -0.11 ..."/>
 * The same settings on a scan magnified 4x swap the 3x3 kernel for an unsharp
 * mask whose radius follows the magnification, so sharpening acts on the real
 * strokes instead of on the grid left by enlarging the image.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.ArchiveScanFilters = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  // Slider definitions, grouped and ordered as shown. `def` is the value the viewer starts with.
  const ADJUST_CONTROLS = [
    {
      key: 'exposure',
      label: 'Exposure',
      group: 'Light',
      min: -100,
      max: 100,
      def: 0,
      hint: 'Overall brightness, like a longer or shorter camera exposure. Example: +30 for a scan made too dark.',
    },
    {
      key: 'highlights',
      label: 'Highlights',
      group: 'Light',
      min: -100,
      max: 100,
      def: 0,
      hint: 'Brightens or tames only the light areas. Example: \u221260 brings back detail in glare on a shiny copper plate.',
    },
    {
      key: 'shadows',
      label: 'Shadows',
      group: 'Light',
      min: -100,
      max: 100,
      def: 0,
      hint: 'Lifts or deepens only the dark areas. Example: +60 opens up writing lost in a dark stain.',
    },
    {
      key: 'whites',
      label: 'Whites',
      group: 'Light',
      min: -100,
      max: 100,
      def: 0,
      hint: 'Sets how bright the brightest tone is. Example: +40 turns yellowed paper closer to white.',
    },
    {
      key: 'contrast',
      label: 'Contrast',
      group: 'Contrast & detail',
      min: -100,
      max: 100,
      def: 22,
      hint: 'Pushes darks darker and lights lighter around middle grey. Example: +22 (the default) makes ink a little bolder against paper.',
    },
    {
      key: 'clarity',
      label: 'Clarity',
      group: 'Contrast & detail',
      min: -100,
      max: 100,
      def: 0,
      hint: 'Local contrast: makes strokes stand out from the surface around them. Example: +40 lifts faint scratched letters off a palm leaf. Negative values soften.',
    },
    {
      key: 'sharpen',
      label: 'Sharpening',
      group: 'Contrast & detail',
      min: 0,
      max: 150,
      def: 45,
      hint: 'Edge crispness. Example: 45 (the default) firms up letter edges; 0 shows edges exactly as scanned.',
    },
    {
      key: 'cleanPaper',
      label: 'Clean paper',
      group: 'Contrast & detail',
      min: 0,
      max: 100,
      def: 0,
      hint: 'Smooths paper grain and speckle while leaving dark ink untouched (for dark writing on lighter paper or palm leaf). Example: 60 to 100 on grainy aged scans.',
    },
    {
      key: 'dehaze',
      label: 'Dehaze',
      group: 'Color & haze',
      min: -100,
      max: 100,
      def: 0,
      hint: 'Cuts the flat grey veil of a faded scan by deepening the darks and enriching color. Example: +50 on a washed-out photocopy.',
    },
    {
      key: 'vibrance',
      label: 'Vibrance',
      group: 'Color & haze',
      min: -100,
      max: 100,
      def: 0,
      hint: 'Color intensity. Example: \u221260 tones down yellowed or orange aged paper; \u2212100 makes the page grayscale.',
    },
  ];

  const CONTROL_BY_KEY = {};
  for (let i = 0; i < ADJUST_CONTROLS.length; i++) CONTROL_BY_KEY[ADJUST_CONTROLS[i].key] = ADJUST_CONTROLS[i];

  // A scan counts as magnified once one real pixel covers more than this many device pixels.
  const MAGNIFIED_FROM = 1.3;
  const CLARITY_SIGMA_CSS = 10;
  const TONE_TABLE_SIZE = 33;

  function defaultAdjust() {
    const out = {};
    for (let i = 0; i < ADJUST_CONTROLS.length; i++) out[ADJUST_CONTROLS[i].key] = ADJUST_CONTROLS[i].def;
    return out;
  }

  /** Clamps and rounds raw slider values; missing or invalid keys fall back to their default. */
  function normalizeAdjust(raw) {
    const out = {};
    for (let i = 0; i < ADJUST_CONTROLS.length; i++) {
      const c = ADJUST_CONTROLS[i];
      const v = raw && raw[c.key] !== undefined && raw[c.key] !== null ? Number(raw[c.key]) : NaN;
      out[c.key] = Number.isFinite(v) ? Math.max(c.min, Math.min(c.max, Math.round(v))) : c.def;
    }
    return out;
  }

  function isDefaultAdjust(adj) {
    const a = normalizeAdjust(adj);
    return ADJUST_CONTROLS.every((c) => a[c.key] === c.def);
  }

  /** True when every slider sits at zero, so the scan is shown exactly as the archive serves it. */
  function isNeutralAdjust(adj) {
    const a = normalizeAdjust(adj);
    return ADJUST_CONTROLS.every((c) => a[c.key] === 0);
  }

  function clamp01(v) {
    return v < 0 ? 0 : v > 1 ? 1 : v;
  }

  /**
   * Monotone cubic curve (Fritsch-Carlson) through sorted points; never overshoots, so a tone
   * curve built with it cannot reverse light and dark.
   */
  function monotoneCurve(xs, ys) {
    const n = xs.length;
    const d = new Array(n - 1);
    const m = new Array(n);
    for (let i = 0; i < n - 1; i++) d[i] = (ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]);
    m[0] = d[0];
    m[n - 1] = d[n - 2];
    for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
    for (let i = 0; i < n - 1; i++) {
      if (d[i] === 0) {
        m[i] = 0;
        m[i + 1] = 0;
      } else {
        const a = m[i] / d[i];
        const b = m[i + 1] / d[i];
        const s = a * a + b * b;
        if (s > 9) {
          const t = 3 / Math.sqrt(s);
          m[i] = t * a * d[i];
          m[i + 1] = t * b * d[i];
        }
      }
    }
    return (x) => {
      if (x <= xs[0]) return ys[0];
      if (x >= xs[n - 1]) return ys[n - 1];
      let i = 0;
      while (i < n - 2 && x > xs[i + 1]) i++;
      const h = xs[i + 1] - xs[i];
      const t = (x - xs[i]) / h;
      const t2 = t * t;
      const t3 = t2 * t;
      return (
        (2 * t3 - 3 * t2 + 1) * ys[i] +
        (t3 - 2 * t2 + t) * h * m[i] +
        (-2 * t3 + 3 * t2) * ys[i + 1] +
        (t3 - t2) * h * m[i + 1]
      );
    };
  }

  /**
   * When the tone settings reduce to "multiply and add" (exposure, whites and contrast only),
   * returns that `{ slope, intercept }`; otherwise null. Example: the default contrast 22 gives
   * `{ slope: 1.22, intercept: -0.11 }`.
   */
  function toneAffine(adj) {
    const a = normalizeAdjust(adj);
    if (a.highlights !== 0 || a.shadows !== 0 || a.dehaze !== 0) return null;
    const gain = Math.pow(2, a.exposure / 50 / 2.2) / (1 - 0.25 * (a.whites / 100));
    const c = a.contrast / 100;
    const slope = c >= 0 ? 1 + c : 1 + c / 2;
    return { slope: gain * slope, intercept: 0.5 * (1 - slope) };
  }

  /**
   * Builds the tone curve for one colour channel: maps an input tone (0 = black, 1 = white) to
   * the adjusted tone. Steps, in order: exposure, whites, dehaze, contrast, highlights/shadows.
   */
  function buildToneFunction(adj) {
    const a = normalizeAdjust(adj);
    const gain = Math.pow(2, a.exposure / 50 / 2.2) / (1 - 0.25 * (a.whites / 100));
    const d = a.dehaze / 100;
    const c = a.contrast / 100;
    const slope = c >= 0 ? 1 + c : 1 + c / 2;
    const curve =
      a.highlights !== 0 || a.shadows !== 0
        ? monotoneCurve(
            [0, 0.25, 0.5, 0.75, 1],
            [0, 0.25 + 0.18 * (a.shadows / 100), 0.5, 0.75 + 0.18 * (a.highlights / 100), 1]
          )
        : null;
    return (x) => {
      let v = x * gain;
      if (d > 0) {
        // Deepen the darks (move the black point up), then lift mid tones back to where they were.
        const black = 0.16 * d;
        v = (v - black) / (1 - black);
        v = v <= 0 ? 0 : Math.pow(v, 1 - 0.16 * d);
      } else if (d < 0) {
        // Negative dehaze adds a veil: blend towards light grey.
        v = v * (1 + 0.3 * d) - 0.3 * d * 0.8;
      }
      v = clamp01(0.5 + (v - 0.5) * slope);
      if (curve) v = clamp01(curve(v));
      return v;
    };
  }

  function fmt(v, digits) {
    const s = Number(v).toFixed(digits === undefined ? 4 : digits);
    return s.indexOf('.') >= 0 ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
  }

  /**
   * How to sharpen at a given magnification (`magnification` = device pixels per real scan
   * pixel). Up to 1.3 the classic 3x3 kernel is right. Beyond that the picture has been
   * enlarged, and a 3x3 kernel would only trace the grid left by the enlarging, so an unsharp
   * mask with a radius of half a real pixel is used instead.
   * Example: sharpening 45 at magnification 4 -> `{ kind: 'usm', sigmaDevice: 2, amount: 1.64 }`.
   */
  function sharpenPlan(adj, magnification) {
    const a = normalizeAdjust(adj);
    const s = a.sharpen / 100;
    if (s <= 0) return { kind: 'none' };
    const m = Number(magnification) > 0 ? Number(magnification) : 1;
    if (m <= MAGNIFIED_FROM) return { kind: 'conv', neighbor: s, center: 1 + 4 * s };
    const sigmaDevice = Math.round(0.5 * m * 8) / 8;
    const amount = 4 * s * Math.min(1.7, 1.35 / Math.pow(sigmaDevice, 0.57));
    return { kind: 'usm', sigmaDevice, amount };
  }

  /**
   * Builds the filter primitive list for one image layer.
   * `ctx.magnification`: device pixels per real scan pixel for that layer (1 = shown at its own
   * resolution). `ctx.dpr`: device pixel ratio, to express blur radii in CSS pixels.
   * Returns `[]` when nothing needs filtering (all sliders at zero).
   */
  function buildScanFilterPrimitives(adj, ctx) {
    const a = normalizeAdjust(adj);
    const dpr = Math.max(1, Number(ctx && ctx.dpr) || 1);
    const prims = [];
    let prev = 'SourceGraphic';
    let seq = 0;
    const push = (tag, attrs) => {
      const result = `r${++seq}`;
      prims.push({ tag, attrs: Object.assign({ in: prev }, attrs, { result }) });
      prev = result;
      return result;
    };
    // out = in + amount * (in - blurred in), with the blur clamped at the picture edge.
    const pushUnsharp = (sigmaCss, amount) => {
      const src = prev;
      const blurred = `b${++seq}`;
      prims.push({
        tag: 'feGaussianBlur',
        attrs: { in: src, stdDeviation: fmt(sigmaCss, 3), edgeMode: 'duplicate', result: blurred },
      });
      const result = `r${++seq}`;
      prims.push({
        tag: 'feComposite',
        attrs: { in: src, in2: blurred, operator: 'arithmetic', k1: '0', k2: fmt(1 + amount), k3: fmt(-amount), k4: '0', result },
      });
      prev = result;
    };

    if (a.dehaze !== 0 || a.vibrance !== 0) {
      const dehazeSat = 1 + 0.3 * (a.dehaze / 100);
      const vib = a.vibrance / 100;
      const vibSat = vib >= 0 ? 1 + 0.8 * vib : 1 + vib;
      const sat = Math.max(0, dehazeSat * vibSat);
      if (Math.abs(sat - 1) > 1e-6) {
        push('feColorMatrix', { type: 'saturate', values: fmt(sat) });
      }
    }
    if (a.clarity !== 0) {
      const c = a.clarity / 100;
      pushUnsharp(CLARITY_SIGMA_CSS, c > 0 ? 0.7 * c : 0.5 * c);
    }
    const sharp = sharpenPlan(a, ctx && ctx.magnification);
    if (sharp.kind === 'conv') {
      const n = fmt(-sharp.neighbor);
      // edgeMode must stay "none": the SVG default ("duplicate") makes Chrome re-filter the whole
      // page image for every raster tile when it renders without a GPU.
      push('feConvolveMatrix', {
        order: '3',
        kernelMatrix: `0 ${n} 0 ${n} ${fmt(sharp.center)} ${n} 0 ${n} 0`,
        edgeMode: 'none',
        preserveAlpha: 'true',
      });
    } else if (sharp.kind === 'usm') {
      pushUnsharp(sharp.sigmaDevice / dpr, sharp.amount);
    }

    const affine = toneAffine(a);
    if (affine) {
      if (Math.abs(affine.slope - 1) > 1e-6 || Math.abs(affine.intercept) > 1e-6) {
        const s = fmt(affine.slope);
        const b = fmt(affine.intercept);
        // One feColorMatrix rasters faster than the equivalent feComponentTransfer.
        push('feColorMatrix', { type: 'matrix', values: `${s} 0 0 0 ${b} 0 ${s} 0 0 ${b} 0 0 ${s} 0 ${b} 0 0 0 1 0` });
      }
    } else {
      const tone = buildToneFunction(a);
      const vals = [];
      for (let i = 0; i < TONE_TABLE_SIZE; i++) vals.push(fmt(tone(i / (TONE_TABLE_SIZE - 1))));
      const table = vals.join(' ');
      const result = `r${++seq}`;
      prims.push({
        tag: 'feComponentTransfer',
        attrs: { in: prev, result },
        children: ['feFuncR', 'feFuncG', 'feFuncB'].map((tag) => ({ tag, attrs: { type: 'table', tableValues: table } })),
      });
      prev = result;
    }

    if (a.cleanPaper > 0) {
      const t = a.cleanPaper / 100;
      const src = prev;
      // Dilate slightly before blurring so the smoothed paper estimate excludes adjacent dark
      // strokes instead of casting grey halos around lines of text.
      const dilated = `p${++seq}`;
      prims.push({
        tag: 'feMorphology',
        attrs: { in: src, operator: 'dilate', radius: t < 0.4 ? '1' : '2', result: dilated },
      });
      const bg = `p${++seq}`;
      prims.push({
        tag: 'feGaussianBlur',
        attrs: { in: dilated, stdDeviation: fmt(1.5 + 3.0 * t, 3), edgeMode: 'duplicate', result: bg },
      });
      // Luminance-to-alpha mask (0 on dark ink, smoothstep up to maxBlend on lighter paper) keeps
      // thin glyph hairlines and diacritics untouched while replacing background speckle.
      const lum = `p${++seq}`;
      prims.push({
        tag: 'feColorMatrix',
        attrs: {
          in: src,
          type: 'matrix',
          values: '0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0.2126 0.7152 0.0722 0 0',
          result: lum,
        },
      });
      const low = 0.72 - 0.24 * t;
      const high = low + 0.14;
      const maxBlend = Math.min(1, 0.45 + 0.55 * t);
      const maskVals = [];
      for (let i = 0; i < TONE_TABLE_SIZE; i++) {
        const u = clamp01((i / (TONE_TABLE_SIZE - 1) - low) / (high - low));
        maskVals.push(fmt(u * u * (3 - 2 * u) * maxBlend));
      }
      const mask = `p${++seq}`;
      prims.push({
        tag: 'feComponentTransfer',
        attrs: { in: lum, result: mask },
        children: [{ tag: 'feFuncA', attrs: { type: 'table', tableValues: maskVals.join(' ') } }],
      });
      const maskedBg = `p${++seq}`;
      prims.push({
        tag: 'feComposite',
        attrs: { in: bg, in2: mask, operator: 'in', result: maskedBg },
      });
      const merged = `r${++seq}`;
      prims.push({
        tag: 'feComposite',
        attrs: { in: maskedBg, in2: src, operator: 'over', result: merged },
      });
      prev = merged;
    }
    return prims;
  }

  function attrsToMarkup(attrs) {
    return Object.keys(attrs)
      .map((k) => ` ${k}="${String(attrs[k]).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}"`)
      .join('');
  }

  /** Serializes primitives to SVG markup; also serves as a change signature for a filter. */
  function primitivesToMarkup(prims) {
    return (prims || [])
      .map((p) =>
        p.children && p.children.length
          ? `<${p.tag}${attrsToMarkup(p.attrs)}>${p.children.map((c) => `<${c.tag}${attrsToMarkup(c.attrs)} />`).join('')}</${p.tag}>`
          : `<${p.tag}${attrsToMarkup(p.attrs)} />`
      )
      .join('');
  }

  function equalAdjust(a, b) {
    const na = normalizeAdjust(a);
    const nb = normalizeAdjust(b);
    for (let i = 0; i < ADJUST_CONTROLS.length; i++) {
      const k = ADJUST_CONTROLS[i].key;
      if (na[k] !== nb[k]) return false;
    }
    return true;
  }

  /** Short human summary of sliders that differ from default, e.g. "Clarity +40, Shadows +60". */
  function summarizeAdjustDiff(adj) {
    const a = normalizeAdjust(adj);
    const parts = [];
    for (let i = 0; i < ADJUST_CONTROLS.length; i++) {
      const c = ADJUST_CONTROLS[i];
      const v = a[c.key];
      if (v === c.def) continue;
      const fmt = v > 0 && c.min < 0 ? `+${v}` : v < 0 ? `\u2212${Math.abs(v)}` : String(v);
      parts.push(`${c.label} ${fmt}`);
    }
    return parts.join(', ');
  }

  /**
   * Maintains a compact 2-slot recent adjustment history `[latest, prior]`.
   * Updating sliders on the same `(itemId, page)` updates slot 0 in place so
   * continuous dragging never wipes out the earlier page's adjustment in slot 1.
   */
  function recordAdjustHistory(history, adj, meta) {
    const norm = normalizeAdjust(adj);
    const list = Array.isArray(history)
      ? history
          .filter((e) => e && e.adj && !isDefaultAdjust(e.adj))
          .map((e) => ({
            adj: normalizeAdjust(e.adj),
            itemId: String(e.itemId || ''),
            page: Math.max(0, Math.round(Number(e.page) || 0)),
          }))
          .slice(0, 2)
      : [];
    if (isDefaultAdjust(norm)) return list;
    const entry = {
      adj: norm,
      itemId: String((meta && meta.itemId) || ''),
      page: Math.max(0, Math.round(Number(meta && meta.page) || 0)),
    };
    if (
      list.length > 0 &&
      list[0].itemId === entry.itemId &&
      list[0].page === entry.page
    ) {
      return [entry, ...list.slice(1, 2)];
    }
    if (list.length > 0 && equalAdjust(list[0].adj, entry.adj)) {
      return [entry, ...list.slice(1, 2)];
    }
    return [entry, ...list].slice(0, 2);
  }

  /** Picks the newest stored adjustment that actually differs from `currentAdj`, or null. */
  function pickCopyableAdjust(history, currentAdj) {
    if (!Array.isArray(history)) return null;
    const cur = normalizeAdjust(currentAdj);
    for (let i = 0; i < history.length; i++) {
      const e = history[i];
      if (!e || !e.adj) continue;
      const cand = normalizeAdjust(e.adj);
      if (isDefaultAdjust(cand)) continue;
      if (!equalAdjust(cand, cur)) {
        return {
          adj: cand,
          itemId: String(e.itemId || ''),
          page: Math.max(0, Math.round(Number(e.page) || 0)),
        };
      }
    }
    return null;
  }

  return {
    ADJUST_CONTROLS,
    CONTROL_BY_KEY,
    MAGNIFIED_FROM,
    defaultAdjust,
    normalizeAdjust,
    isDefaultAdjust,
    isNeutralAdjust,
    equalAdjust,
    summarizeAdjustDiff,
    recordAdjustHistory,
    pickCopyableAdjust,
    monotoneCurve,
    toneAffine,
    buildToneFunction,
    sharpenPlan,
    buildScanFilterPrimitives,
    primitivesToMarkup,
  };
});
