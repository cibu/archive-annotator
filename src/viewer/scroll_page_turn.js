/**
 * Continuous 3-page reading window and resolution-aware cache helpers for
 * Archive Annotator's scan viewer.
 *
 * Pure, DOM-free math that powers seamless vertical scrolling across pages
 * without jump-cuts, blank decode frames, or loading banners:
 *   - `decideContinuousPromotion`: determines when the viewport midpoint has
 *     crossed from the active page into the pre-rendered previous or next page
 *     (with hysteresis so boundaries never oscillate).
 *   - `computePromotedScrollTop`: computes the exact scrollTop after swapping
 *     the 3-page window so the pixels on screen stay anchored to the exact same
 *     viewport position (0px shift, even across unequal page heights or page 1).
 *   - `selectBestCachedIiif`: picks an already-decoded IIIF image for a page
 *     across resolution tiers so zooming or turning pages never misses cache
 *     or flashes a loading message when a decoded scan is already in memory.
 *   - `takePinchGrip` / `placePinchedPage`: where a page belongs while two fingers hold it.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.ArchiveScrollPageTurn = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const DEFAULTS = Object.freeze({
    hysteresisPx: 20,
    edgeTolPx: 3,
  });

  /**
   * Normalizes an IIIF resolution token (`'max'`, `Infinity`, or positive width)
   * into a comparable numeric score.
   */
  function normalizeResScore(res) {
    if (res === 'max' || res === Infinity) return Infinity;
    const n = Number(res);
    return Number.isFinite(n) && n > 0 ? n : 1100;
  }

  /**
   * Computes whether a scroll container is currently at its top and/or bottom edge.
   */
  function measureScrollEdges(metrics, edgeTolPx) {
    const tol = Number.isFinite(edgeTolPx) ? Math.max(0, edgeTolPx) : DEFAULTS.edgeTolPx;
    const scrollTop = Math.max(0, Number(metrics && metrics.scrollTop) || 0);
    const scrollHeight = Math.max(0, Number(metrics && metrics.scrollHeight) || 0);
    const clientHeight = Math.max(0, Number(metrics && metrics.clientHeight) || 0);
    const maxScroll = Math.max(0, scrollHeight - clientHeight);
    const scrollable = maxScroll > tol;
    const atTop = !scrollable || scrollTop <= tol;
    const atBottom = !scrollable || scrollTop >= maxScroll - tol;
    return { maxScroll, scrollable, atTop, atBottom };
  }

  /**
   * Decides whether the viewport has scrolled far enough into the pre-rendered
   * previous or next neighbor page to promote it into the active page slot.
   *
   * Coordinates (`stageTop`, `prevBottom`, `nextTop`) are in viewport/client
   * pixels (e.g. from `getBoundingClientRect()`). Using client coordinates makes
   * the check invariant to container padding, borders, zoom, and rotation.
   *
   * Example:
   *   stageTop = 100, clientHeight = 800 -> viewMid = 500.
   *   When next page's top edge glides above 480 (500 - 20px hysteresis),
   *   more than half the reading viewport now shows the next page -> returns +1.
   */
  function decideContinuousPromotion(input) {
    if (!input || typeof input !== 'object') return 0;
    const stageTop = Number(input.stageTop) || 0;
    const clientHeight = Number(input.clientHeight) || 0;
    if (clientHeight <= 0) return 0;
    const hyst = Number.isFinite(input.hysteresisPx)
      ? Math.max(0, input.hysteresisPx)
      : DEFAULTS.hysteresisPx;
    const viewMid = stageTop + clientHeight * 0.5;

    if (input.hasNext && Number.isFinite(input.nextTop) && input.nextTop < viewMid - hyst) {
      return 1;
    }
    if (input.hasPrev && Number.isFinite(input.prevBottom) && input.prevBottom > viewMid + hyst) {
      return -1;
    }
    return 0;
  }

  /**
   * Computes the exact `stageEl.scrollTop` after promoting a neighbor page so
   * that its top edge remains at the exact same screen pixel (`desiredClientDelta`
   * relative to `stageTop`) with zero visible jump.
   *
   *   desiredClientDelta = oldTargetRect.top - stageRect.top
   *   newSurfaceTopInScroll = newSurfaceRect.top - stageRect.top + currentScrollTop
   *   nextScrollTop = max(0, round(newSurfaceTopInScroll - desiredClientDelta))
   */
  function computePromotedScrollTop(input) {
    if (!input || typeof input !== 'object') return 0;
    const stageTop = Number(input.stageTop) || 0;
    const desiredClientDelta = Number(input.desiredClientDelta) || 0;
    const newSurfaceTop = Number(input.newSurfaceTop) || 0;
    const currentScrollTop = Number(input.currentScrollTop) || 0;
    const newSurfTopInScroll = newSurfaceTop - stageTop + currentScrollTop;
    return Math.max(0, Math.round(newSurfTopInScroll - desiredClientDelta));
  }

  /**
   * Selects the best already-decoded cached IIIF entry for `idx` when requesting
   * `targetUrl` at `requestedRes`.
   *
   * - Exact `targetUrl` match -> `{ entry, needsUpgrade: false }`
   * - Cached entry at >= `requestedRes` -> `{ entry, needsUpgrade: false }`
   *   (avoids unnecessary network fetch or loading banner when zooming out)
   * - Cached entry at < `requestedRes` -> `{ entry, needsUpgrade: true }`
   *   (renders immediately at 0ms with zero loading banner while silently
   *   upgrading to the sharper tier in the background)
   * - None -> `null`
   */
  function selectBestCachedIiif(entries, idx, targetUrl, requestedRes) {
    if (!Array.isArray(entries) || entries.length === 0) return null;
    const reqScore = normalizeResScore(requestedRes);
    let exactMatch = null;
    let bestAtOrAbove = null;
    let bestAtOrAboveScore = Infinity;
    let bestBelow = null;
    let bestBelowScore = -1;

    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (!e || e.idx !== idx || !e.img) continue;
      if (e.img.complete === false || !(Number(e.img.naturalWidth) > 0)) continue;
      if (targetUrl && e.url === targetUrl) {
        exactMatch = e;
        break;
      }
      const score = normalizeResScore(e.res);
      if (score >= reqScore) {
        if (!bestAtOrAbove || score < bestAtOrAboveScore) {
          bestAtOrAbove = e;
          bestAtOrAboveScore = score;
        }
      } else if (score > bestBelowScore) {
        bestBelow = e;
        bestBelowScore = score;
      }
    }

    if (exactMatch) return { entry: exactMatch, needsUpgrade: false };
    if (bestAtOrAbove) return { entry: bestAtOrAbove, needsUpgrade: false };
    if (bestBelow) return { entry: bestBelow, needsUpgrade: true };
    return null;
  }

  /**
   * Computes the page indices to eagerly warm for seamless scrolling:
   * active's immediate next & previous pages come first (ordered by reading
   * direction), followed by lookahead pages.
   */
  function computeImmediateNeighbors(activeIdx, totalPages, browseDir) {
    const total = Number(totalPages) || 0;
    const idx = Number(activeIdx);
    if (total <= 1 || !Number.isFinite(idx) || idx < 0 || idx >= total) return [];
    const dir = browseDir === -1 ? -1 : 1;
    const out = [];
    const first = idx + dir;
    const second = idx - dir;
    if (first >= 0 && first < total) out.push(first);
    if (second >= 0 && second < total) out.push(second);
    return out;
  }

  /**
   * What two fingers are holding: the page point halfway between them, how far apart they are and the
   * zoom at that moment. Taken when the second finger lands, and again whenever a different pair of
   * fingers takes over, so the page never jumps when a finger is lifted and put back.
   */
  function takePinchGrip(input) {
    const page = input.page;
    return {
      dist: Math.max(1, Number(input.dist) || 1),
      zoom: input.zoom,
      rx: page.width > 0 ? (input.midX - page.left) / page.width : 0.5,
      ry: page.height > 0 ? (input.midY - page.top) / page.height : 0.5,
    };
  }

  /**
   * Where the pinched page belongs for the current finger positions: its zoom and the place of its
   * top-left corner, in stage pixels. The held page point stays under the fingers, except that the
   * page never leaves the range the scroller can reach. So what is shown during the pinch is always a
   * position the scroller can hold afterwards, and lifting the fingers changes nothing on screen.
   *
   * `base` is the layout when the pinch began: page `width`/`height` at `zoom`, the height of
   * everything `above` and `below` the page (this grows with the zoom too), the stage's visible
   * `viewW`/`viewH` and its padding.
   *
   * Example: a 400 x 640 page in a 400 x 700 stage, held at its middle (rx = ry = 0.5) with the
   * fingers around (200, 320). Spreading them to 2.5x gives a 1000 x 1600 page whose corner sits at
   * (200 - 500, 320 - 800) = (-300, -480).
   */
  function placePinchedPage(input) {
    const { grip, base } = input;
    const zoom = Math.max(input.minPct, Math.min(input.maxPct, grip.zoom * (input.dist / grip.dist)));
    const scale = zoom / base.zoom;
    const width = base.width * scale;
    const height = base.height * scale;

    const innerW = base.viewW - base.padLeft - base.padRight;
    let left = base.padLeft + Math.max(0, (innerW - width) / 2);
    if (width > innerW) {
      const maxX = Math.max(0, base.padLeft + width - base.viewW);
      left -= Math.max(0, Math.min(maxX, left + grip.rx * width - input.midX));
    }

    let top = base.padTop + base.above * scale;
    const maxY = Math.max(0, top + height + base.below * scale + base.padBottom - base.viewH);
    top -= Math.max(0, Math.min(maxY, top + grip.ry * height - input.midY));
    return { zoom, scale, left, top };
  }

  return {
    DEFAULTS,
    normalizeResScore,
    measureScrollEdges,
    decideContinuousPromotion,
    computePromotedScrollTop,
    selectBestCachedIiif,
    computeImmediateNeighbors,
    takePinchGrip,
    placePinchedPage,
  };
});
