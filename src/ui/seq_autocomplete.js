/**
 * @fileoverview Minimal `:` preset and `seq:` short-name autocomplete combobox
 * (plus `U+` trigger button) shared by the main catalog search bar and the
 * viewer's OCR Find input.
 *
 * Exposes `window.ArchiveSeqAutocomplete` in browsers and `module.exports` in Node.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.ArchiveSeqAutocomplete = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  let instanceSeq = 0;

  function makeEl(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function isAtTokenStartOrAfterSeq(value, caret) {
    const before = String(value || '').slice(0, caret);
    let inQuote = false;
    for (let i = 0; i < before.length; i++) {
      const ch = before[i];
      if (ch === '"' || ch === '\u201c' || ch === '\u201d') inQuote = !inQuote;
    }
    if (inQuote) return false;
    return before.length === 0 || /\s$/.test(before) || /(?:^|\s)seq$/i.test(before);
  }

  function renderPreviewFragment(P, text, lang) {
    const frag = document.createDocumentFragment();
    const infos = P.describeUnicodeChars ? P.describeUnicodeChars(text) : [];
    let visibleBuf = '';
    let prevVisible = false;
    const flushVisible = () => {
      if (!visibleBuf) return;
      const span = makeEl('span', 'seq-ac-preview-glyph', visibleBuf);
      if (lang) span.setAttribute('lang', lang);
      frag.appendChild(span);
      visibleBuf = '';
    };
    for (let i = 0; i < infos.length; i++) {
      const info = infos[i];
      if (info.isFormat) {
        flushVisible();
        frag.appendChild(makeEl('span', 'seq-ac-badge', info.badge));
        prevVisible = false;
      } else {
        visibleBuf += info.isCombining && !prevVisible ? info.display : info.char;
        prevVisible = true;
      }
    }
    flushVisible();
    if (infos.length > 0) {
      frag.appendChild(makeEl('span', 'seq-ac-preview-codes', infos.map((x) => `U+${x.hex}`).join(' ')));
    }
    return frag;
  }

  function createSeqAutocomplete(opts) {
    const {
      input,
      button,
      mountEl,
      P,
      isMainBar = false,
      getAnchorEl,
      mozhiCtrl,
      onBeforeOpen,
      onDraftUpdate,
      onCommit,
      onDismiss,
    } = opts || {};

    if (!input || !P || !P.getSeqAutocompleteContext || !P.getSeqSuggestions) {
      return {
        isOpen: () => false,
        isDraftActive: () => false,
        close: () => {},
        sync: () => {},
        destroy: () => {},
      };
    }

    const uid = ++instanceSeq;
    const listId = `seq-ac-list-${uid}`;
    const popEl = makeEl('div', 'seq-ac-popover');
    popEl.setAttribute('aria-hidden', 'true');
    const headEl = makeEl('div', 'seq-ac-head is-hidden');
    const listEl = makeEl('div', 'seq-ac-list');
    listEl.id = listId;
    listEl.setAttribute('role', 'listbox');
    listEl.setAttribute('aria-label', 'Unicode character and sequence suggestions');
    const footEl = makeEl('div', 'seq-ac-foot is-hidden');
    popEl.appendChild(headEl);
    popEl.appendChild(listEl);
    popEl.appendChild(footEl);
    (mountEl || document.body).appendChild(popEl);

    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', 'false');
    input.setAttribute('aria-controls', listId);

    let open = false;
    let activeIndex = -1;
    let currentCtx = null;
    let currentItems = [];
    let currentListSig = '';
    let dismissedKey = '';
    let autoInsertedColon = null;
    let listeningViewport = false;
    let destroyed = false;

    const getCaret = () =>
      typeof input.selectionStart === 'number' ? input.selectionStart : String(input.value || '').length;

    const stateKey = () => `${input.value}@${getCaret()}`;

    const setMozhiSuspended = (flag) => {
      if (mozhiCtrl && typeof mozhiCtrl.setSuspended === 'function') {
        mozhiCtrl.setSuspended(Boolean(flag));
      }
    };

    const syncButtonState = () => {
      if (!button) return;
      button.classList.toggle('is-active', open);
      button.setAttribute('aria-expanded', String(open));
    };

    const updateActiveDescendant = () => {
      const rows = listEl.children;
      for (let i = 0; i < rows.length; i++) {
        const isAct = i === activeIndex;
        rows[i].classList.toggle('is-active', isAct);
        rows[i].setAttribute('aria-selected', String(isAct));
        if (isAct && rows[i].scrollIntoView) rows[i].scrollIntoView({ block: 'nearest' });
      }
      if (activeIndex >= 0 && rows[activeIndex]) {
        input.setAttribute('aria-activedescendant', rows[activeIndex].id);
      } else {
        input.removeAttribute('aria-activedescendant');
      }
    };

    const position = () => {
      if (!open || destroyed) return;
      const anchor = (getAnchorEl && getAnchorEl()) || input;
      const rect = anchor.getBoundingClientRect();
      const vv = window.visualViewport;
      const vpLeft = vv ? vv.offsetLeft : 0;
      const vpTop = vv ? vv.offsetTop : 0;
      const vpW = vv ? vv.width : window.innerWidth;
      const vpH = vv ? vv.height : window.innerHeight;
      const pad = 8;
      const width = Math.max(220, Math.min(Math.max(rect.width, 320), Math.min(480, vpW - pad * 2)));
      const left = Math.max(vpLeft + pad, Math.min(rect.left, vpLeft + vpW - width - pad));
      const spaceBelow = vpTop + vpH - rect.bottom - pad;
      const spaceAbove = rect.top - vpTop - pad;
      const popH = popEl.offsetHeight || 240;
      const placeBelow = spaceBelow >= Math.min(popH, 220) || spaceBelow >= spaceAbove;
      const avail = placeBelow ? spaceBelow : spaceAbove;
      const maxH = Math.max(140, Math.min(360, avail - 4));
      popEl.style.width = `${Math.round(width)}px`;
      popEl.style.left = `${Math.round(left)}px`;
      popEl.style.maxHeight = `${Math.round(maxH)}px`;
      if (placeBelow) {
        popEl.style.top = `${Math.round(rect.bottom + 4)}px`;
        popEl.style.bottom = 'auto';
      } else {
        popEl.style.top = 'auto';
        popEl.style.bottom = `${Math.round(window.innerHeight - rect.top + 4)}px`;
      }
    };

    const bindViewportListeners = (on) => {
      if (on === listeningViewport) return;
      listeningViewport = on;
      const fn = on ? 'addEventListener' : 'removeEventListener';
      window[fn]('resize', position);
      window[fn]('scroll', position, true);
      if (window.visualViewport) {
        window.visualViewport[fn]('resize', position);
        window.visualViewport[fn]('scroll', position);
      }
    };

    const maybeRevertAutoColon = () => {
      if (!autoInsertedColon) return false;
      const snap = autoInsertedColon;
      autoInsertedColon = null;
      if (input.value !== snap.value) return false;
      input.value = snap.prevValue;
      try {
        input.setSelectionRange(snap.prevPos, snap.prevPos);
      } catch (_) {}
      if (onDraftUpdate) onDraftUpdate(input.value);
      return true;
    };

    const close = (restoreFocus, closeOpts) => {
      const co = closeOpts || {};
      const wasOpen = open;
      if (co.revertAutoColon) maybeRevertAutoColon();
      else autoInsertedColon = null;
      if (co.markDismissed) dismissedKey = stateKey();
      open = false;
      activeIndex = -1;
      currentItems = [];
      currentListSig = '';
      popEl.classList.remove('is-open');
      popEl.setAttribute('aria-hidden', 'true');
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
      syncButtonState();
      bindViewportListeners(false);
      const stillInCtx = Boolean(P.getSeqAutocompleteContext(input.value, getCaret()));
      setMozhiSuspended(stillInCtx && document.activeElement === input);
      if (restoreFocus && !destroyed) input.focus({ preventScroll: true });
      if (wasOpen && !co.silentDismiss && onDismiss) onDismiss(input.value);
    };

    const replaceRange = (start, end, text) => {
      const val = String(input.value || '');
      input.value = val.slice(0, start) + text + val.slice(end);
      const nextPos = start + text.length;
      try {
        input.setSelectionRange(nextPos, nextPos);
      } catch (_) {}
      autoInsertedColon = null;
      dismissedKey = '';
    };

    const selectItem = (item) => {
      if (!item || !currentCtx) return;
      const val = String(input.value || '');
      const afterChar = val[currentCtx.replaceEnd] || '';
      if (item.kind === 'preset') {
        const suffix = afterChar && !/\s/.test(afterChar) ? ' ' : '';
        replaceRange(currentCtx.replaceStart, currentCtx.replaceEnd, item.insert + suffix);
        close(true, { markDismissed: true, silentDismiss: true });
        setMozhiSuspended(false);
        if (onCommit) onCommit(input.value);
        return;
      }
      if (item.kind === 'script') {
        replaceRange(currentCtx.replaceStart, currentCtx.replaceEnd, item.insert);
        setMozhiSuspended(true);
        if (onDraftUpdate) onDraftUpdate(input.value);
        sync(true);
        return;
      }
      if (item.kind === 'char') {
        const suffix = afterChar === ' ' ? '' : ' ';
        replaceRange(currentCtx.replaceStart, currentCtx.replaceEnd, item.insert + suffix);
        if (afterChar === ' ') {
          const skipPos = currentCtx.replaceStart + item.insert.length + 1;
          try {
            input.setSelectionRange(skipPos, skipPos);
          } catch (_) {}
        }
        setMozhiSuspended(true);
        if (onDraftUpdate) onDraftUpdate(input.value);
        sync(true);
      }
    };

    const renderHead = (ctx, items) => {
      headEl.textContent = '';
      if (ctx.mode !== 'seq') {
        headEl.classList.add('is-hidden');
        return;
      }
      headEl.classList.remove('is-hidden');
      const fp = ctx.fullParsed || ctx.parsed;
      const topRow = makeEl('div', 'seq-ac-head-row');
      topRow.appendChild(makeEl('span', 'seq-ac-script-pill', fp.unknownScript ? fp.unknownScript : fp.scriptLabel));
      const decodedSoFar = fp.tokens
        .filter((t) => !t.unknown)
        .map((t) => t.char)
        .join('');
      if (decodedSoFar) {
        const prevWrap = makeEl('span', 'seq-ac-preview');
        prevWrap.appendChild(renderPreviewFragment(P, decodedSoFar, fp.scriptLang));
        topRow.appendChild(prevWrap);
      }
      headEl.appendChild(topRow);

      let noteText = '';
      let noteCls = 'seq-ac-note';
      if (fp.unknownScript) {
        noteText = `Unknown script "${fp.unknownScript}". Use default Malayalam, seq:deva:, or seq:taml:.`;
        noteCls += ' is-warn';
      } else if (fp.isEmpty) {
        noteText = 'Type a name like KA or SIGN, or switch with seq:deva: / seq:taml:.';
      } else if (fp.unknown.length > 0) {
        const visibleUnknown = fp.unknown.filter(
          (tok, idx) => !(items.length > 0 && idx === fp.unknown.length - 1 && tok === ctx.pref)
        );
        if (visibleUnknown.length > 0) {
          noteText = `Unknown token: ${visibleUnknown.join(', ')}`;
          noteCls += ' is-warn';
        }
      } else if (fp.ok) {
        if (isMainBar) {
          if (fp.matchedSpec) {
            noteText = 'Pre-indexed raw OCR. Press Enter to search.';
          } else if (P.isSeqPreservedByIndex && P.isSeqPreservedByIndex(fp.text)) {
            noteText = 'Searches titles, authors, and normalized OCR words. Press Enter to search.';
          } else {
            const isSingleChillu =
              fp.script === 'mlym' && /^[\u0d23\u0d28\u0d30\u0d32\u0d33\u0d15]\u0d4d\u200d$/.test(fp.text);
            noteText = isSingleChillu
              ? 'Not indexed per base. Use :ml-zwj-chillu across catalog, or Find inside a book.'
              : 'Stripped or folded by catalog index. Open a book and use Find for exact matches.';
          }
        } else {
          noteText = 'Press Enter to find in this book.';
        }
      }
      if (noteText) headEl.appendChild(makeEl('div', noteCls, noteText));
    };

    const renderList = (ctx, items) => {
      listEl.textContent = '';
      if (!items.length) {
        if (ctx.mode === 'preset') {
          listEl.appendChild(makeEl('div', 'seq-ac-empty', `No preset matching ":${ctx.query}".`));
          listEl.classList.remove('is-hidden');
        } else {
          listEl.classList.add('is-hidden');
        }
        return;
      }
      listEl.classList.remove('is-hidden');
      const frag = document.createDocumentFragment();
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const row = makeEl('div', 'seq-ac-option');
        row.id = `${listId}-opt-${i}`;
        row.setAttribute('role', 'option');
        row.setAttribute('aria-selected', 'false');
        row.dataset.idx = String(i);
        if (item.kind === 'preset') {
          const sp = item.spec;
          const sw = makeEl('span', 'seq-ac-swatch');
          if (sp.swatch) {
            const gl = makeEl('span', 'seq-ac-swatch-glyph', sp.swatch);
            gl.setAttribute('lang', 'ml');
            sw.appendChild(gl);
          }
          if (sp.swatchBadge) sw.appendChild(makeEl('span', 'seq-ac-badge', sp.swatchBadge));
          row.appendChild(sw);

          const body = makeEl('span', 'seq-ac-opt-body');
          const line1 = makeEl('span', 'seq-ac-opt-main');
          line1.appendChild(makeEl('span', 'seq-ac-slug', `:${sp.slug}`));
          line1.appendChild(makeEl('span', 'seq-ac-title', sp.title));
          const line2 = makeEl('span', 'seq-ac-opt-sub', `${sp.seqText} · ${sp.codesText}`);
          body.appendChild(line1);
          body.appendChild(line2);
          row.appendChild(body);
        } else if (item.kind === 'script') {
          const sw = makeEl('span', 'seq-ac-swatch');
          sw.appendChild(makeEl('span', 'seq-ac-badge', item.script));
          row.appendChild(sw);
          const body = makeEl('span', 'seq-ac-opt-body seq-ac-opt-inline');
          body.appendChild(makeEl('span', 'seq-ac-slug', `seq:${item.script}:`));
          body.appendChild(makeEl('span', 'seq-ac-title', `Switch to ${item.label}`));
          row.appendChild(body);
        } else {
          const en = item.entry;
          const sw = makeEl('span', 'seq-ac-swatch');
          if (en.isFormat) {
            sw.appendChild(makeEl('span', 'seq-ac-badge', en.badge));
          } else {
            const gl = makeEl('span', 'seq-ac-swatch-glyph', en.display);
            if (item.scriptLang) gl.setAttribute('lang', item.scriptLang);
            sw.appendChild(gl);
          }
          row.appendChild(sw);
          const body = makeEl('span', 'seq-ac-opt-body seq-ac-opt-inline');
          body.appendChild(makeEl('span', 'seq-ac-slug', en.token));
          body.appendChild(makeEl('span', 'seq-ac-code', `U+${en.hex}`));
          row.appendChild(body);
        }
        frag.appendChild(row);
      }
      listEl.appendChild(frag);
    };

    const renderFoot = (ctx) => {
      footEl.textContent = '';
      if (ctx.mode !== 'preset') {
        footEl.classList.add('is-hidden');
        return;
      }
      footEl.classList.remove('is-hidden');
      const btn = makeEl('button', 'seq-ac-foot-btn', 'Build any short-name sequence with seq:');
      btn.type = 'button';
      btn.tabIndex = -1;
      btn.addEventListener('click', () => {
        if (!currentCtx) return;
        replaceRange(currentCtx.replaceStart, currentCtx.replaceEnd, 'seq: ');
        setMozhiSuspended(true);
        if (onDraftUpdate) onDraftUpdate(input.value);
        sync(true);
      });
      footEl.appendChild(btn);
    };

    const sync = (forceOpen) => {
      if (destroyed) return;
      if (autoInsertedColon && input.value !== autoInsertedColon.value) {
        autoInsertedColon = null;
      }
      const focused = document.activeElement === input;
      const ctx = focused || forceOpen ? P.getSeqAutocompleteContext(input.value, getCaret()) : null;
      setMozhiSuspended(Boolean(ctx) && focused);
      if (!ctx) {
        if (open) close(false);
        return;
      }
      const key = stateKey();
      if (!forceOpen && dismissedKey === key) return;
      dismissedKey = '';
      const items = P.getSeqSuggestions(ctx, 10);
      const sig = `${ctx.mode}|${ctx.script || ''}|${items.map((x) => x.insert).join(',')}`;
      if (sig !== currentListSig) {
        activeIndex = -1;
        currentListSig = sig;
      }
      currentCtx = ctx;
      currentItems = items;
      if (!open) {
        if (onBeforeOpen) onBeforeOpen();
        open = true;
        popEl.classList.add('is-open');
        popEl.setAttribute('aria-hidden', 'false');
        input.setAttribute('aria-expanded', 'true');
        syncButtonState();
        bindViewportListeners(true);
      }
      renderHead(ctx, items);
      renderList(ctx, items);
      renderFoot(ctx);
      updateActiveDescendant();
      position();
    };

    const onKeyDownCapture = (e) => {
      if (destroyed) return;
      const caret = getCaret();
      if (e.key === ':' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (isAtTokenStartOrAfterSeq(input.value, caret)) setMozhiSuspended(true);
      }
      if (!open) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!currentItems.length) return;
        e.preventDefault();
        e.stopPropagation();
        const step = e.key === 'ArrowDown' ? 1 : -1;
        activeIndex =
          activeIndex < 0
            ? step > 0
              ? 0
              : currentItems.length - 1
            : (activeIndex + step + currentItems.length) % currentItems.length;
        updateActiveDescendant();
      } else if (e.key === 'Enter' && !e.isComposing) {
        if (activeIndex >= 0 && currentItems[activeIndex]) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();
          selectItem(currentItems[activeIndex]);
        } else {
          close(false, { markDismissed: true, revertAutoColon: true, silentDismiss: true });
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        close(true, { markDismissed: true, revertAutoColon: true });
      }
    };

    const onInput = () => {
      dismissedKey = '';
      sync(false);
    };
    const onKeyUp = (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Escape' || e.key === 'Enter') return;
      sync(false);
    };
    const onInputClick = () => sync(false);
    const onPopMouseDown = (e) => {
      // Keep focus on the text input while clicking options or scrolling the list.
      e.preventDefault();
    };
    const onListClick = (e) => {
      const row = e.target.closest ? e.target.closest('.seq-ac-option') : null;
      if (!row) return;
      const idx = Number(row.dataset.idx);
      if (idx >= 0 && currentItems[idx]) selectItem(currentItems[idx]);
    };
    const onListPointerMove = (e) => {
      const row = e.target.closest ? e.target.closest('.seq-ac-option') : null;
      if (!row) return;
      const idx = Number(row.dataset.idx);
      if (idx >= 0 && idx !== activeIndex) {
        activeIndex = idx;
        updateActiveDescendant();
      }
    };
    const onOutsidePointerDown = (e) => {
      if (!open) return;
      const t = e.target;
      if (popEl.contains(t) || input.contains(t) || (button && button.contains(t))) return;
      close(false, { markDismissed: true, revertAutoColon: true });
    };
    const onFocusIn = (e) => {
      if (!open) return;
      const t = e.target;
      if (popEl.contains(t) || t === input || (button && button.contains(t))) return;
      close(false, { markDismissed: true, revertAutoColon: true });
    };
    const onButtonMouseDown = (e) => {
      e.preventDefault();
    };
    const onButtonClick = (e) => {
      e.stopPropagation();
      if (open) {
        close(true, { markDismissed: true, revertAutoColon: true });
        return;
      }
      const val = String(input.value || '');
      const pos = document.activeElement === input ? getCaret() : val.length;
      input.focus({ preventScroll: true });
      const existing = P.getSeqAutocompleteContext(val, pos);
      if (existing) {
        try {
          input.setSelectionRange(pos, pos);
        } catch (_) {}
        dismissedKey = '';
        sync(true);
        return;
      }
      const prefix = pos > 0 && !/\s/.test(val[pos - 1]) ? ' :' : ':';
      setMozhiSuspended(true);
      input.value = val.slice(0, pos) + prefix + val.slice(pos);
      const nextPos = pos + prefix.length;
      try {
        input.setSelectionRange(nextPos, nextPos);
      } catch (_) {}
      autoInsertedColon = { value: input.value, prevValue: val, prevPos: pos };
      dismissedKey = '';
      if (onDraftUpdate) onDraftUpdate(input.value);
      sync(true);
    };

    input.addEventListener('keydown', onKeyDownCapture, true);
    input.addEventListener('input', onInput);
    input.addEventListener('keyup', onKeyUp);
    input.addEventListener('click', onInputClick);
    popEl.addEventListener('mousedown', onPopMouseDown);
    listEl.addEventListener('click', onListClick);
    listEl.addEventListener('pointermove', onListPointerMove);
    document.addEventListener('pointerdown', onOutsidePointerDown, true);
    document.addEventListener('focusin', onFocusIn, true);
    if (button) {
      button.addEventListener('mousedown', onButtonMouseDown);
      button.addEventListener('click', onButtonClick);
    }

    return {
      isOpen: () => open,
      isDraftActive: () => open,
      close,
      sync,
      destroy: () => {
        destroyed = true;
        close(false, { silentDismiss: true });
        setMozhiSuspended(false);
        input.removeEventListener('keydown', onKeyDownCapture, true);
        input.removeEventListener('input', onInput);
        input.removeEventListener('keyup', onKeyUp);
        input.removeEventListener('click', onInputClick);
        popEl.removeEventListener('mousedown', onPopMouseDown);
        listEl.removeEventListener('click', onListClick);
        listEl.removeEventListener('pointermove', onListPointerMove);
        document.removeEventListener('pointerdown', onOutsidePointerDown, true);
        document.removeEventListener('focusin', onFocusIn, true);
        if (button) {
          button.removeEventListener('mousedown', onButtonMouseDown);
          button.removeEventListener('click', onButtonClick);
        }
        if (popEl.parentNode) popEl.parentNode.removeChild(popEl);
      },
    };
  }

  return { createSeqAutocomplete };
});
