/**
 * Page rotation geometry for the document viewer.
 *
 * A scan can be turned in quarter turns (0, 90, 180, 270 degrees clockwise). Only the picture
 * turns: annotations, OCR boxes and deep-zoom tiles keep living in the page's own, unrotated
 * coordinate space, so a mark made on a turned page still sits on the same letters when the
 * page is turned back or opened from a shared link.
 *
 * These helpers convert between the two spaces, both expressed as fractions (0 to 1):
 *   - "unit" space: (u, v) across and down the unrotated page
 *   - "view" space: (a, b) across and down the box the turned page occupies on screen
 *
 * Example: at 90 degrees clockwise the page's top-left corner (u=0, v=0) is shown at the
 * top-right of the view box, so `unitToView(90, 0, 0)` returns `[1, 0]`.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.ArchiveScanGeometry = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  /** Snaps any angle to 0, 90, 180 or 270 (clockwise). Example: -90 -> 270, 450 -> 90. */
  function normalizeRotation(deg) {
    const turns = Math.round((Number(deg) || 0) / 90);
    return (((turns % 4) + 4) % 4) * 90;
  }

  /** True for 90 and 270, where the page's width and height swap on screen. */
  function isQuarterTurn(rot) {
    const r = normalizeRotation(rot);
    return r === 90 || r === 270;
  }

  function rotateBy(rot, deltaDeg) {
    return normalizeRotation(normalizeRotation(rot) + (Number(deltaDeg) || 0));
  }

  /** Page point (u, v) -> where it is shown, (a, b), inside the turned page's box. */
  function unitToView(rot, u, v) {
    switch (normalizeRotation(rot)) {
      case 90:
        return [1 - v, u];
      case 180:
        return [1 - u, 1 - v];
      case 270:
        return [v, 1 - u];
      default:
        return [u, v];
    }
  }

  /** Inverse of `unitToView`: a point (a, b) of the turned page's box -> page point (u, v). */
  function viewToUnit(rot, a, b) {
    switch (normalizeRotation(rot)) {
      case 90:
        return [b, 1 - a];
      case 180:
        return [1 - a, 1 - b];
      case 270:
        return [1 - b, a];
      default:
        return [a, b];
    }
  }

  /**
   * Page rectangle (x, y, w, h in unit space) -> its bounding box on screen `{ a0, b0, a1, b1 }`.
   * Example: an OCR line box, to scroll it into view on a turned page.
   */
  function unitRectToView(rot, x, y, w, h) {
    const p = unitToView(rot, x, y);
    const q = unitToView(rot, x + w, y + h);
    return {
      a0: Math.min(p[0], q[0]),
      b0: Math.min(p[1], q[1]),
      a1: Math.max(p[0], q[0]),
      b1: Math.max(p[1], q[1]),
    };
  }

  /**
   * Screen rectangle (view space corners) -> the page rectangle it covers `{ u0, v0, u1, v1 }`.
   * Example: the visible part of a turned page, to pick which deep-zoom tiles to load.
   */
  function viewRectToUnit(rot, a0, b0, a1, b1) {
    const p = viewToUnit(rot, a0, b0);
    const q = viewToUnit(rot, a1, b1);
    return {
      u0: Math.min(p[0], q[0]),
      v0: Math.min(p[1], q[1]),
      u1: Math.max(p[0], q[0]),
      v1: Math.max(p[1], q[1]),
    };
  }

  /**
   * Height per 1000 units of width of the page as shown, given the unrotated page's.
   * Example: a portrait page with `aspectH` 1414 turned 90 degrees is shown 707 high per 1000 wide.
   */
  function viewAspectH(rot, aspectH) {
    const a = Math.max(1, Number(aspectH) || 1414);
    return isQuarterTurn(rot) ? 1000000 / a : a;
  }

  return {
    normalizeRotation,
    isQuarterTurn,
    rotateBy,
    unitToView,
    viewToUnit,
    unitRectToView,
    viewRectToUnit,
    viewAspectH,
  };
});
