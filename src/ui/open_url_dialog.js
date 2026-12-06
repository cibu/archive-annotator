/**
 * Modular "Open & Annotate Any URL" modal dialog for Archive Annotator.
 *
 * Accepts Internet Archive, Wikisource/Commons, British Library EAP, Wellcome,
 * Bavarian State Library (BSB/MDZ), Tübingen OpenDigi, Gallica, Bodleian,
 * Cambridge CUDL, arbitrary IIIF v2/v3 manifests, and direct CORS PDFs.
 * When given a Google Books URL, explains why iframe rendering blocks overlays
 * and runs a 1-click live Internet Archive public-domain mirror lookup.
 */
(function (root, factory) {
  const api = factory(root.ArchiveSources, root.ArchiveDocuments);
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.ArchiveUrlDialog = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function (Sources, DocProviders) {
  'use strict';

  const SAMPLE_LINKS = [
    {
      label: 'Travancore Archaeological Series Vol. 1',
      url: 'https://archive.org/details/in.ernet.dli.2015.367520',
    },
    {
      label: 'Gundert Legacy Scan (proofread OCR)',
      url: 'https://ml.wikisource.org/wiki/%E0%B4%B8%E0%B5%82%E0%B4%9A%E0%B4%BF%E0%B4%95:11E607.pdf',
    },
    {
      label: 'Central Kerala Manuscript Bundle',
      url: 'https://eap.bl.uk/archive-file/EAP1320-3-3',
    },
    {
      label: 'The Travancore State Manual',
      url: 'https://iiif.wellcomecollection.org/presentation/v2/b29352708',
    },
    {
      label: 'Tohfut-ul-mujahideen (with hOCR)',
      url: 'https://www.digitale-sammlungen.de/en/view/bsb10218757',
    },
  ];

  function escapeHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * Creates a reusable Open URL dialog controller bound to `#open-url-backdrop`.
   */
  function createOpenUrlDialog({ backdropEl, onOpenTarget, pushFocusScope, popFocusScope }) {
    if (!backdropEl) {
      return { open: () => {}, close: () => false, isOpen: () => false };
    }

    const inputEl = backdropEl.querySelector('#open-url-input');
    const submitBtn = backdropEl.querySelector('#open-url-submit');
    const closeBtn = backdropEl.querySelector('#open-url-close');
    const feedbackEl = backdropEl.querySelector('#open-url-feedback');
    const samplesEl = backdropEl.querySelector('#open-url-samples');
    const modalCard = backdropEl.querySelector('.open-url-modal');

    if (samplesEl) {
      samplesEl.innerHTML = SAMPLE_LINKS.map(
        (s) =>
          `<button type="button" class="example-pill open-url-sample" data-sample-url="${escapeHtml(s.url)}">${escapeHtml(s.label)}</button>`
      ).join('');
      samplesEl.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-sample-url]');
        if (!btn) return;
        const u = btn.dataset.sampleUrl || '';
        if (inputEl) inputEl.value = u;
        handleSubmit(u);
      });
    }

    const isOpen = () => !backdropEl.classList.contains('is-hidden');

    const close = (restoreFocus = true) => {
      if (!isOpen()) return false;
      backdropEl.classList.add('is-hidden');
      document.body.style.overflow = '';
      if (popFocusScope) popFocusScope('open-url', restoreFocus);
      return true;
    };

    const renderGoogleBooksHelper = (parsed) => {
      if (!feedbackEl) return;
      const defaultQ = parsed.queryHint || 'Travancore Archaeological Series';
      feedbackEl.classList.remove('is-hidden');
      feedbackEl.innerHTML = `
        <div class="open-url-gb-note">
          <p class="open-url-gb-msg">${escapeHtml(parsed.explanation)}</p>
          <div class="open-url-gb-row">
            <input type="text" id="open-url-gb-query" class="open-url-gb-input" value="${escapeHtml(defaultQ)}" placeholder="Enter book title to find public-domain mirror…" />
            <button type="button" id="open-url-gb-search" class="btn-secondary">Find mirror on Archive.org</button>
          </div>
          <div id="open-url-gb-results" class="open-url-gb-results"></div>
        </div>
      `;
      const qIn = feedbackEl.querySelector('#open-url-gb-query');
      const sBtn = feedbackEl.querySelector('#open-url-gb-search');
      const resBox = feedbackEl.querySelector('#open-url-gb-results');

      const runLookup = async () => {
        const q = (qIn && qIn.value ? qIn.value : '').trim();
        if (!q || !resBox) return;
        resBox.innerHTML = '<div class="open-url-gb-status">Searching Internet Archive public-domain scans…</div>';
        try {
          const hits = await DocProviders.searchInternetArchiveMirrors(q, 8);
          if (!hits.length) {
            resBox.innerHTML = '<div class="open-url-gb-status">No open scans matched that title. Try shorter keywords.</div>';
            return;
          }
          resBox.innerHTML = hits
            .map(
              (h, idx) => `
              <button type="button" class="open-url-gb-hit" data-gb-idx="${idx}">
                <span class="open-url-gb-hit-title">${escapeHtml(h.title)}</span>
                <span class="open-url-gb-hit-meta">${escapeHtml(
                  [h.year ? String(h.year) : '', h.authors[0] || '', h.scanner === 'google' ? 'Google scan' : '']
                    .filter(Boolean)
                    .join(' · ')
                )}</span>
              </button>`
            )
            .join('');
          resBox.querySelectorAll('[data-gb-idx]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const hit = hits[Number(btn.dataset.gbIdx)];
              if (!hit) return;
              close(false);
              onOpenTarget({
                ok: true,
                source: 'ia',
                sourceId: hit.sourceId,
                key: hit.key,
                itemUrl: hit.itemUrl,
                titleHint: hit.title,
                yearHint: hit.year,
                authorsHint: hit.authors,
              });
            });
          });
        } catch (err) {
          resBox.innerHTML = `<div class="open-url-gb-status">Lookup failed: ${escapeHtml(err.message)}</div>`;
        }
      };

      if (sBtn) sBtn.addEventListener('click', runLookup);
      if (qIn) {
        qIn.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            runLookup();
          }
        });
      }
      if (parsed.queryHint) runLookup();
    };

    const handleSubmit = (overrideRaw) => {
      const raw = String(overrideRaw !== undefined ? overrideRaw : inputEl ? inputEl.value : '').trim();
      if (!raw) {
        if (feedbackEl) {
          feedbackEl.classList.remove('is-hidden');
          feedbackEl.innerHTML = '<p class="open-url-err">Paste an archive page link, IIIF manifest URL, or PDF URL.</p>';
        }
        return;
      }
      const parsed = Sources.parseExternalUrl(raw);
      if (!parsed) {
        if (feedbackEl) {
          feedbackEl.classList.remove('is-hidden');
          feedbackEl.innerHTML =
            '<p class="open-url-err">URL format not recognized. Paste an Internet Archive, Wikisource, British Library EAP, Wellcome, BSB, Tübingen, IIIF manifest, or direct PDF link.</p>';
        }
        return;
      }
      if (!parsed.ok && parsed.unsupported === 'google_books') {
        renderGoogleBooksHelper(parsed);
        return;
      }
      close(false);
      onOpenTarget(parsed);
    };

    if (submitBtn) submitBtn.addEventListener('click', () => handleSubmit());
    if (closeBtn) closeBtn.addEventListener('click', () => close(true));
    if (inputEl) {
      inputEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          handleSubmit();
        }
      });
    }
    backdropEl.addEventListener('click', (e) => {
      if (e.target === backdropEl) close(true);
    });

    const open = (prefillUrl = '', autoRunGoogleBooks = false) => {
      backdropEl.classList.remove('is-hidden');
      document.body.style.overflow = 'hidden';
      if (feedbackEl) {
        feedbackEl.classList.add('is-hidden');
        feedbackEl.innerHTML = '';
      }
      if (inputEl) {
        inputEl.value = prefillUrl || '';
        setTimeout(() => {
          inputEl.focus();
          inputEl.select();
        }, 20);
      }
      if (pushFocusScope) pushFocusScope('open-url', modalCard || backdropEl, inputEl || closeBtn);
      if (autoRunGoogleBooks && prefillUrl) {
        handleSubmit(prefillUrl);
      }
    };

    return { open, close, isOpen };
  }

  return { createOpenUrlDialog, SAMPLE_LINKS };
});
