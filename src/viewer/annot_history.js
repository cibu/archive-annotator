/**
 * Unbounded (infinite) undo/redo history for document viewer annotations.
 *
 * Stores deep-cloned snapshots of the book's annotation list along a linear cursor.
 * Any completed mutation (draw, move, resize, curve bend, arrow-head toggle, recolor,
 * text/U+ Chars edit, card resize, remove, or clear) calls `commit(annotations, page)`.
 * No-op commits (identical serialized state) are ignored so stale redo entries survive
 * accidental clicks or unchanged edits.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.ArchiveAnnotHistory = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  /** Deep-clones a single annotation mark, including optional nested OCR ranges. */
  function cloneAnnotation(a) {
    if (!a || typeof a !== 'object') return a;
    const copy = {};
    const keys = Object.keys(a);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const v = a[k];
      if (v === undefined) continue;
      if ((k === 'ocrRange' || k === 'ocrRange2') && v && typeof v === 'object') {
        copy[k] = { ...v };
      } else if (v && typeof v === 'object' && !Array.isArray(v)) {
        copy[k] = { ...v };
      } else if (Array.isArray(v)) {
        copy[k] = v.slice();
      } else {
        copy[k] = v;
      }
    }
    return copy;
  }

  function cloneAnnotations(list) {
    if (!Array.isArray(list) || list.length === 0) return [];
    const out = new Array(list.length);
    for (let i = 0; i < list.length; i++) {
      out[i] = cloneAnnotation(list[i]);
    }
    return out;
  }

  /** Canonical JSON for an annotation list so key insertion order never causes false diffs. */
  function serializeMark(m) {
    if (!m || typeof m !== 'object') return JSON.stringify(m);
    const keys = Object.keys(m).sort();
    const parts = [];
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const v = m[k];
      if (v === undefined) continue;
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        parts.push(JSON.stringify(k) + ':' + serializeMark(v));
      } else {
        parts.push(JSON.stringify(k) + ':' + JSON.stringify(v));
      }
    }
    return '{' + parts.join(',') + '}';
  }

  function serializeAnnotations(list) {
    if (!Array.isArray(list) || list.length === 0) return '[]';
    const parts = new Array(list.length);
    for (let i = 0; i < list.length; i++) {
      parts[i] = serializeMark(list[i]);
    }
    return '[' + parts.join(',') + ']';
  }

  /**
   * Finds which page changed between two annotation snapshots so cross-page undo/redo
   * can navigate directly to the affected page. Prefers `preferredPage` if it changed.
   */
  function findChangedPage(beforeList, afterList, preferredPage) {
    const byPageBefore = new Map();
    const byPageAfter = new Map();
    const pages = new Set();

    const collect = (list, map) => {
      if (!Array.isArray(list)) return;
      for (let i = 0; i < list.length; i++) {
        const m = list[i];
        if (!m || !Number.isInteger(m.page)) continue;
        pages.add(m.page);
        let arr = map.get(m.page);
        if (!arr) {
          arr = [];
          map.set(m.page, arr);
        }
        arr.push(serializeMark(m));
      }
    };

    collect(beforeList, byPageBefore);
    collect(afterList, byPageAfter);

    const changed = [];
    pages.forEach((pg) => {
      const a = (byPageBefore.get(pg) || []).join(',');
      const b = (byPageAfter.get(pg) || []).join(',');
      if (a !== b) changed.push(pg);
    });

    if (changed.length === 0) return null;
    if (Number.isInteger(preferredPage) && changed.includes(preferredPage)) {
      return preferredPage;
    }
    changed.sort((x, y) => x - y);
    return changed[0];
  }

  /**
   * Creates an unbounded undo/redo history controller seeded with `initialList`.
   *
   * Example:
   *   const h = createAnnotHistory([], 1);
   *   h.commit([{ page: 1, type: 'b', x1: 10, y1: 10, x2: 50, y2: 50, color: 'r' }], 1);
   *   h.undo(1); // -> { annotations: [], targetPage: 1 }
   *   h.redo(1); // -> { annotations: [{ ... }], targetPage: 1 }
   */
  function createAnnotHistory(initialList, initialPage) {
    let stack = [
      {
        annotations: cloneAnnotations(initialList),
        json: serializeAnnotations(initialList),
        page: Number.isInteger(initialPage) ? initialPage : 1,
      },
    ];
    let cursor = 0;

    return {
      commit(list, page) {
        const nextJson = serializeAnnotations(list);
        if (nextJson === stack[cursor].json) return false;
        if (cursor < stack.length - 1) {
          stack.length = cursor + 1;
        }
        stack.push({
          annotations: cloneAnnotations(list),
          json: nextJson,
          page: Number.isInteger(page) ? page : stack[cursor].page,
        });
        cursor = stack.length - 1;
        return true;
      },

      canUndo() {
        return cursor > 0;
      },

      canRedo() {
        return cursor < stack.length - 1;
      },

      undoCount() {
        return cursor;
      },

      redoCount() {
        return stack.length - 1 - cursor;
      },

      undo(currentPage) {
        if (cursor <= 0) return null;
        const prev = stack[cursor];
        cursor -= 1;
        const next = stack[cursor];
        return {
          annotations: cloneAnnotations(next.annotations),
          targetPage: findChangedPage(prev.annotations, next.annotations, currentPage),
        };
      },

      redo(currentPage) {
        if (cursor >= stack.length - 1) return null;
        const prev = stack[cursor];
        cursor += 1;
        const next = stack[cursor];
        return {
          annotations: cloneAnnotations(next.annotations),
          targetPage: findChangedPage(prev.annotations, next.annotations, currentPage),
        };
      },

      reset(list, page) {
        stack = [
          {
            annotations: cloneAnnotations(list),
            json: serializeAnnotations(list),
            page: Number.isInteger(page) ? page : 1,
          },
        ];
        cursor = 0;
      },
    };
  }

  return {
    cloneAnnotation,
    cloneAnnotations,
    serializeAnnotations,
    findChangedPage,
    createAnnotHistory,
  };
});
