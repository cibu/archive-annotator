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
   * Captures the normalized page coordinates (rx, ry) directly under the pinch
   * midpoint at the start of a two-finger gesture.
   */
  function computePinchAnchor(midX, midY, surfaceRect) {
    if (!surfaceRect || !(surfaceRect.width > 0) || !(surfaceRect.height > 0)) {
      return { rx: 0.5, ry: 0.5 };
    }
    const rx = (Number(midX) - surfaceRect.left) / surfaceRect.width;
    const ry = (Number(midY) - surfaceRect.top) / surfaceRect.height;
    return {
      rx: Math.max(-0.25, Math.min(1.25, Number.isFinite(rx) ? rx : 0.5)),
      ry: Math.max(-0.25, Math.min(1.25, Number.isFinite(ry) ? ry : 0.5)),
    };
  }

  /**
   * Computes the target zoom percentage (1% precision for smooth touch pinching)
   * and scroll offsets that keep `(anchorRx, anchorRy)` on `surfaceRect` pinned
   * directly under `(midX, midY)` inside `stageRect`.
   */
  function computePinchZoomPct(startZoom, startDist, curDist, minPct, maxPct) {
    const baseZoom = Number(startZoom) || 100;
    const d0 = Math.max(1, Number(startDist) || 1);
    const d1 = Math.max(1, Number(curDist) || d0);
    const lo = Number.isFinite(minPct) ? minPct : 50;
    const hi = Number.isFinite(maxPct) ? maxPct : 2000;
    return Math.max(lo, Math.min(hi, Math.round(baseZoom * (d1 / d0))));
  }

  function computePinchScrollTarget(input) {
    if (!input || typeof input !== 'object') return { scrollLeft: 0, scrollTop: 0 };
    const stageLeft = Number(input.stageLeft) || 0;
    const stageTop = Number(input.stageTop) || 0;
    const surfLeftRect = Number(input.surfaceLeft) || 0;
    const surfTopRect = Number(input.surfaceTop) || 0;
    const surfW = Math.max(1, Number(input.surfaceWidth) || 1);
    const surfH = Math.max(1, Number(input.surfaceHeight) || 1);
    const curSL = Math.max(0, Number(input.currentScrollLeft) || 0);
    const curST = Math.max(0, Number(input.currentScrollTop) || 0);
    const midX = Number(input.midX) || 0;
    const midY = Number(input.midY) || 0;
    const rx = Number.isFinite(input.anchorRx) ? input.anchorRx : 0.5;
    const ry = Number.isFinite(input.anchorRy) ? input.anchorRy : 0.5;

    const ptrX = midX - stageLeft;
    const ptrY = midY - stageTop;
    const surfLeftInScroll = surfLeftRect - stageLeft + curSL;
    const surfTopInScroll = surfTopRect - stageTop + curST;
    return {
      scrollLeft: Math.max(0, Math.round(surfLeftInScroll + rx * surfW - ptrX)),
      scrollTop: Math.max(0, Math.round(surfTopInScroll + ry * surfH - ptrY)),
    };
  }

  return {
    DEFAULTS,
    normalizeResScore,
    measureScrollEdges,
    decideContinuousPromotion,
    computePromotedScrollTop,
    selectBestCachedIiif,
    computeImmediateNeighbors,
    computePinchAnchor,
    computePinchZoomPct,
    computePinchScrollTarget,
  };
});
