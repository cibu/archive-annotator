/**
 * Continuous edge-scroll page-turn controller for the Archive Annotator scan stage.
 *
 * Pure, DOM-free state machine that lets readers scroll effortlessly past the bottom
 * of a scan into the next page (landing at its top) or past the top into the previous
 * page (landing at its bottom), while shielding against:
 *   - accidental page flips when a fast scroll first arrives at the bottom/top edge,
 *   - trackpad momentum / inertia double-skipping or scrolling partway down the new page,
 *   - horizontal pan wheel events when zoomed into a wide scan,
 *   - first/last page overscroll (left unhandled so normal parent scroll chaining works).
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
    edgeTolPx: 3,
    restingThresholdPx: 80,
    arrivalThresholdPx: 190,
    arrivalWindowMs: 220,
    gestureResetMs: 450,
    cueDeadzonePx: 16,
    cooldownMinMs: 240,
    cooldownInertiaGapMs: 140,
    cooldownMaxMs: 1100,
    inertiaBreakAfterMs: 280,
    inertiaBreakMinDeltaPx: 30,
    inertiaBreakRatio: 2.5,
    touchPullThresholdPx: 72,
  });

  /**
   * Normalizes a WheelEvent delta into CSS pixels across DOM_DELTA_PIXEL (0),
   * DOM_DELTA_LINE (1), and DOM_DELTA_PAGE (2).
   */
  function normalizeWheelDeltaPx(delta, deltaMode, pageHeight) {
    const val = Number(delta);
    if (!Number.isFinite(val) || val === 0) return 0;
    if (deltaMode === 1) return val * 36;
    if (deltaMode === 2) return val * Math.max(240, Number(pageHeight) || 600);
    return val;
  }

  /**
   * Computes whether a scroll container is currently at its top and/or bottom edge.
   * A non-scrollable stage (e.g. Fit Page in fullscreen) is at both edges at once.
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

  function createScrollPageTurnController(options) {
    const cfg = { ...DEFAULTS, ...(options || {}) };

    // Overscroll buildup at the active boundary
    let accumPx = 0;
    let accumDir = 0; // 1 (next / down) | -1 (prev / up) | 0
    let arrivedMode = false;
    let lastEdgeEventMs = 0;

    // Tracks recent mid-page scrolling so arriving at an edge mid-gesture uses the softer detent
    let lastMidPageScrollMs = 0;
    let lastMidPageDir = 0;

    // Post-turn inertia suppression state
    let cooldownDir = 0;
    let cooldownStartMs = 0;
    let cooldownLastEventMs = 0;
    let cooldownMinAbsDy = Infinity;

    // Tracks direction of an in-flight async page turn to prevent queueing duplicate loads
    let pendingTurnDir = 0;

    const clearAccum = () => {
      accumPx = 0;
      accumDir = 0;
      arrivedMode = false;
      lastEdgeEventMs = 0;
    };

    const clearCooldown = () => {
      cooldownDir = 0;
      cooldownStartMs = 0;
      cooldownLastEventMs = 0;
      cooldownMinAbsDy = Infinity;
    };

    const startCooldown = (dir, absDy, now) => {
      cooldownDir = dir;
      cooldownStartMs = now;
      cooldownLastEventMs = now;
      cooldownMinAbsDy = absDy > 0 ? absDy : Infinity;
      pendingTurnDir = dir;
    };

    const noneResult = () => ({ action: 'none', dir: 0, progress: 0, showCue: false });
    const swallowResult = () => ({ action: 'swallow', dir: 0, progress: 0, showCue: false });

    /**
     * Evaluates a single scan-stage wheel event and returns what the viewer should do:
     *   - 'none':     let native scrolling proceed untouched
     *   - 'swallow':  preventDefault() to absorb post-turn inertia or duplicate loads
     *   - 'progress': preventDefault() and update the edge-turn progress cue
     *   - 'turn':     preventDefault() and flip to `activeIdx + dir`
     */
    function onWheel(input) {
      if (!input || typeof input !== 'object') return noneResult();
      const now = Number.isFinite(input.now) ? input.now : Date.now();
      const dx = normalizeWheelDeltaPx(input.deltaX, input.deltaMode, input.clientHeight);
      const dy = normalizeWheelDeltaPx(input.deltaY, input.deltaMode, input.clientHeight);

      if (dy === 0) return noneResult();
      if (Math.abs(dx) > Math.abs(dy)) {
        clearAccum();
        return noneResult();
      }

      const dir = dy > 0 ? 1 : -1;
      const absDy = Math.abs(dy);

      // 1. Suppress residual trackpad inertia immediately after a page turn
      if (cooldownDir !== 0) {
        if (dir !== cooldownDir) {
          clearCooldown();
        } else {
          const elapsed = now - cooldownStartMs;
          const gap = now - cooldownLastEventMs;
          const expiredByMax = elapsed >= cfg.cooldownMaxMs;
          const expiredByGap = elapsed >= cfg.cooldownMinMs && gap > cfg.cooldownInertiaGapMs;
          const expiredByFreshAcceleration =
            elapsed >= cfg.inertiaBreakAfterMs &&
            cooldownMinAbsDy < Infinity &&
            absDy >= Math.max(cfg.inertiaBreakMinDeltaPx, cooldownMinAbsDy * cfg.inertiaBreakRatio);

          if (expiredByMax || expiredByGap || expiredByFreshAcceleration) {
            clearCooldown();
          } else {
            cooldownLastEventMs = now;
            if (absDy < cooldownMinAbsDy) cooldownMinAbsDy = absDy;
            return swallowResult();
          }
        }
      }

      // 2. While the requested page is still loading over the network, do not stack another turn
      if (input.pageLoading && pendingTurnDir === dir) {
        return swallowResult();
      }

      // 3. Check whether the scan is currently at the boundary in the scroll direction
      const edges = measureScrollEdges(input, cfg.edgeTolPx);
      const atTargetEdge = dir > 0 ? edges.atBottom : edges.atTop;
      const canTurn = dir > 0 ? Boolean(input.canNext) : Boolean(input.canPrev);

      if (!atTargetEdge) {
        lastMidPageScrollMs = now;
        lastMidPageDir = dir;
        clearAccum();
        return noneResult();
      }

      if (!canTurn) {
        clearAccum();
        return noneResult();
      }

      // 4. Accumulate deliberate overscroll at the boundary
      const isFreshGesture =
        accumDir !== dir || (lastEdgeEventMs > 0 && now - lastEdgeEventMs > cfg.gestureResetMs);
      if (isFreshGesture) {
        accumPx = 0;
        accumDir = dir;
        arrivedMode =
          edges.scrollable &&
          lastMidPageDir === dir &&
          lastMidPageScrollMs > 0 &&
          now - lastMidPageScrollMs <= cfg.arrivalWindowMs;
      }

      lastEdgeEventMs = now;
      accumPx += absDy;

      const threshold = arrivedMode ? cfg.arrivalThresholdPx : cfg.restingThresholdPx;
      const progress = Math.max(0, Math.min(1, accumPx / threshold));

      if (accumPx >= threshold) {
        clearAccum();
        startCooldown(dir, absDy, now);
        return { action: 'turn', dir, progress: 1, showCue: true };
      }

      return {
        action: 'progress',
        dir,
        progress,
        showCue: accumPx >= cfg.cueDeadzonePx,
      };
    }

    /** Called once the target page image/canvas finishes committing or errors out. */
    function onPageSettled() {
      pendingTurnDir = 0;
    }

    /** Records a turn triggered by touch pull or keyboard so residual events don't double-fire. */
    function markTurn(dir, now) {
      clearAccum();
      if (dir === 1 || dir === -1) {
        startCooldown(dir, 0, Number.isFinite(now) ? now : Date.now());
      }
    }

    /** Clears all transient overscroll and cooldown state (e.g. on manual thumbnail jump or book close). */
    function reset() {
      clearAccum();
      clearCooldown();
      lastMidPageScrollMs = 0;
      lastMidPageDir = 0;
      pendingTurnDir = 0;
    }

    return {
      config: cfg,
      onWheel,
      onPageSettled,
      markTurn,
      reset,
    };
  }

  return {
    DEFAULTS,
    normalizeWheelDeltaPx,
    measureScrollEdges,
    createScrollPageTurnController,
  };
});
