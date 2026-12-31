/**
 * Custom Markdown (.md) OCR parser and 3-tier scan alignment engine for Archive Annotator.
 *
 * Supports loading an alternate OCR text file from local disk or a URL and aligning every
 * line onto the scan coordinate system so bidirectional hover/click highlighting, scroll
 * sync, whole-book Find, Script transliteration, U+ Chars inspection, and cross-pane
 * annotations work seamlessly on both OCR-backed and scan-only documents.
 *
 * Alignment tiers (chosen per page automatically):
 *   1. `ocr-boxes`: Monotonic DP alignment onto reference built-in OCR line bounding boxes
 *      (Gpura Corpus TEI, BSB hOCR, IA hOCR) using character/bigram similarity and position.
 *   2. `scan-lines`: Visual ink-band detection directly from the scan grayscale pixels
 *      (masking out `[Image/Diagram/Chart/Flag bbox=...]` non-text zones) with optional
 *      2-column gutter detection and structural DP line matching.
 *   3. `proportional`: Layout-weighted proportional placement across the printable page area
 *      (excluding known non-text vertical bands), guaranteeing valid scan-aspect boxes even
 *      when CORS prevents reading image pixels.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.ArchiveMarkdownOcr = api;
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const NON_TEXT_RE =
    /^\[([A-Za-z][A-Za-z0-9 _-]{0,30})\s+bbox\s*=\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\]$/i;
  const PAGE_HEADING_RE =
    /^#{1,6}\s+(?:Page|Pg\.?|p\.?)\s+(\d+)(?:\s+of\s+(\d+))?(?:\s+`([^`]+)`)?(.*)$/i;
  const BOOK_HEADING_RE = /^#\s+(.+?)\s*$/;
  const HTML_PAGE_COMMENT_RE = /^<!--\s*page\s*[:=]?\s*(\d+)\s*-->$/i;
  const PB_TAG_RE = /^<pb\b[^>]*\bn=["']?(\d+)["']?[^>]*\/?>$/i;
  const BRACKET_PAGE_RE = /^\[(?:Page|p\.?)\s*(\d+)\]\s*$/i;
  const HR_RE = /^\s*(?:---+|\*\*\*+|___+)\s*$/;

  /**
   * Normalizes and validates a user-supplied Markdown OCR URL.
   * Automatically rewrites GitHub `/blob/` and `/raw/` viewer URLs to `raw.githubusercontent.com`
   * so browsers can fetch the plain Markdown directly with CORS support.
   *
   * Example:
   *   normalizeMarkdownUrl('https://github.com/u/r/blob/main/a.md')
   *   -> { url: 'https://raw.githubusercontent.com/u/r/main/a.md', label: 'a.md', ... }
   */
  function normalizeMarkdownUrl(rawUrl) {
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed) {
      return { url: '', originalUrl: '', label: '', error: 'Enter a Markdown (.md) URL.' };
    }
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch (_) {
      return {
        url: '',
        originalUrl: trimmed,
        label: '',
        error: 'Enter a valid http:// or https:// URL.',
      };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {
        url: '',
        originalUrl: trimmed,
        label: '',
        error: 'Only http:// and https:// URLs are supported.',
      };
    }

    let fetchUrl = parsed.href;
    const host = parsed.hostname.toLowerCase();
    if (host === 'github.com' || host === 'www.github.com') {
      const m = parsed.pathname.match(/^\/([^/]+)\/([^/]+)\/(?:blob|raw)\/(.+)$/);
      if (m) {
        fetchUrl = `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}`;
      }
    } else if (host === 'gist.github.com') {
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (parts.length >= 2 && !parsed.pathname.includes('/raw')) {
        fetchUrl = `https://gist.githubusercontent.com/${parts[0]}/${parts[1]}/raw`;
      }
    }

    const pathParts = fetchUrl.split('?')[0].split('#')[0].split('/').filter(Boolean);
    let label = pathParts[pathParts.length - 1] || parsed.hostname;
    try {
      label = decodeURIComponent(label);
    } catch (_) {}
    if (label === 'raw' && pathParts.length >= 2) {
      label = `${pathParts[pathParts.length - 2]}.md`;
    }
    return { url: fetchUrl, originalUrl: trimmed, label, error: '' };
  }

  function decodeHtmlEntities(str) {
    return String(str || '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
        const cp = parseInt(hex, 16);
        return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
      })
      .replace(/&#(\d+);/g, (_, dec) => {
        const cp = parseInt(dec, 10);
        return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
      });
  }

  function cleanLatexExpr(expr) {
    let s = String(expr || '');
    // Replace \text{...}, \mathrm{...}, etc. (supports one level of nested braces)
    let prev = '';
    for (let pass = 0; pass < 4 && s !== prev; pass++) {
      prev = s;
      s = s.replace(/\\(?:text|mathrm|mathbf|mathit|operatorname|rm|bf)\s*\{([^{}]*)\}/g, ' $1 ');
      s = s.replace(/\\frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, (_, num, den) => {
        const n = num.trim();
        const d = den.trim();
        const nWrap = /\s/.test(n) ? `(${n})` : n;
        const dWrap = /\s/.test(d) ? `(${d})` : d;
        return `${nWrap}/${dWrap}`;
      });
      s = s.replace(/\\sqrt\s*\{([^{}]+)\}/g, '√($1)');
    }
    s = s
      .replace(/\\times\b/g, '×')
      .replace(/\\div\b/g, '÷')
      .replace(/\\pm\b/g, '±')
      .replace(/\\cdot\b/g, '·')
      .replace(/\\approx\b/g, '≈')
      .replace(/\\neq?\b/g, '≠')
      .replace(/\\leq?\b/g, '≤')
      .replace(/\\geq?\b/g, '≥')
      .replace(/\\left\b|\\right\b|\\quad\b|\\qquad\b/g, ' ')
      .replace(/\\[,;:! ]/g, ' ')
      .replace(/\\([%$&#_{}])/g, '$1')
      .replace(/[{}]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    return s;
  }

  function cleanInlineMarkdown(raw) {
    let s = String(raw || '');
    // Inline display math inside a prose line
    s = s.replace(/\$\$([^$]+)\$\$/g, (_, inner) => cleanLatexExpr(inner.replace(/\\\\/g, ' ')));
    // Inline single-dollar math (avoid clobbering currency like $10)
    s = s.replace(/\$([^$\n]+?)\$/g, (full, inner) => {
      if (/^\s|\s$/.test(inner)) return full;
      if (!/[\\=^_/+*×÷]/.test(inner) && /^\d[\d,.]*$/.test(inner.trim())) return full;
      return cleanLatexExpr(inner);
    });
    // Markdown images & links
    s = s.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
    s = s.replace(/\[([^\]]+)\]\((?:https?:\/\/|\/|#)[^)]*\)/g, '$1');
    // Inline code
    s = s.replace(/`([^`]+)`/g, '$1');
    // Bold & italic (non-greedy, avoid stripping stray single asterisks or snake_case)
    s = s.replace(/\*\*([^*\n]+?)\*\*/g, '$1');
    s = s.replace(/__([^_\n]+?)__/g, '$1');
    s = s.replace(/(^|[\s([{"'])\*([^*\s][^*\n]*?)\*(?=$|[\s.,;:!?)\]}"'])/g, '$1$2');
    // Strip harmless inline HTML tags and decode entities
    s = s.replace(/<br\s*\/?>/gi, ' ');
    s = s.replace(/<\/?(?:b|strong|i|em|u|s|del|ins|sup|sub|span|small|mark|font|p|div)\b[^>]*>/gi, '');
    s = decodeHtmlEntities(s);
    return s.replace(/\s+/g, ' ').trim();
  }

  /**
   * Parses an HTML `<table>...</table>` block into structured table rows.
   * Each row returns `{ cells: [{ text, colspan, isHeader }], text }` where `text`
   * is tab-joined cell text so search, copy, transliteration, and U+ Chars work uniformly.
   */
  function parseHtmlTableBlock(htmlBlock) {
    const rows = [];
    const trRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
    let trMatch;
    while ((trMatch = trRe.exec(htmlBlock)) !== null) {
      const rowHtml = trMatch[1];
      const cells = [];
      const cellRe = /<(t[hd])\b([^>]*)>([\s\S]*?)<\/\1>/gi;
      let cellMatch;
      let anyNonEmpty = false;
      while ((cellMatch = cellRe.exec(rowHtml)) !== null) {
        const isHeader = cellMatch[1].toLowerCase() === 'th';
        const attrs = cellMatch[2] || '';
        const spanMatch = attrs.match(/\bcolspan\s*=\s*["']?(\d+)["']?/i);
        const colspan = spanMatch ? Math.max(1, Math.min(20, parseInt(spanMatch[1], 10) || 1)) : 1;
        const inner = cellMatch[3]
          .replace(/<br\s*\/?>/gi, ' ')
          .replace(/<[^>]+>/g, ' ');
        const text = cleanInlineMarkdown(inner);
        if (text) anyNonEmpty = true;
        cells.push({ text, colspan, isHeader });
      }
      if (cells.length && anyNonEmpty) {
        rows.push({
          cells,
          text: cells.map((c) => c.text).join('\t'),
        });
      }
    }
    let maxCols = 1;
    for (let i = 0; i < rows.length; i++) {
      let cols = 0;
      for (let c = 0; c < rows[i].cells.length; c++) {
        cols += rows[i].cells[c].colspan || 1;
      }
      if (cols > maxCols) maxCols = cols;
    }
    return { rows, maxCols };
  }

  function isMarkdownPipeRow(line) {
    const t = String(line || '').trim();
    return t.includes('|') && /^\|?.+\|.+\|?$/.test(t);
  }

  function isMarkdownPipeDivider(line) {
    const t = String(line || '').trim().replace(/^\|/, '').replace(/\|$/, '');
    const parts = t.split('|').map((s) => s.trim());
    return parts.length >= 2 && parts.every((p) => /^:?-{2,}:?$/.test(p));
  }

  function parseMarkdownPipeTable(rawLines) {
    const rows = [];
    let maxCols = 1;
    for (let i = 0; i < rawLines.length; i++) {
      if (i === 1 && isMarkdownPipeDivider(rawLines[i])) continue;
      if (isMarkdownPipeDivider(rawLines[i])) continue;
      const trimmed = rawLines[i].trim().replace(/^\|/, '').replace(/\|$/, '');
      const parts = trimmed.split('|').map((p) => cleanInlineMarkdown(p));
      if (!parts.some(Boolean)) continue;
      const isHeader = i === 0 && rawLines.length >= 2 && isMarkdownPipeDivider(rawLines[1]);
      const cells = parts.map((text) => ({ text, colspan: 1, isHeader }));
      if (cells.length > maxCols) maxCols = cells.length;
      rows.push({ cells, text: cells.map((c) => c.text).join('\t') });
    }
    return { rows, maxCols };
  }

  /**
   * Parses the Markdown body of a single page into regions, lines, and non-text regions.
   * Preserves physical line breaks inside paragraphs so each printed scan line remains its
   * own alignable `.ocr-line` item.
   */
  function parsePageMarkdownBody(bodyText, pageNum, pageTag) {
    const tag = pageTag || `p${String(pageNum).padStart(3, '0')}`;
    const rawLines = String(bodyText || '').split('\n');

    // Trim trailing page-separator horizontal rule(s) and blank lines
    let end = rawLines.length;
    while (end > 0 && !rawLines[end - 1].trim()) end--;
    if (end > 0 && HR_RE.test(rawLines[end - 1])) {
      end--;
      while (end > 0 && !rawLines[end - 1].trim()) end--;
    }

    const regions = [];
    const lines = [];
    const nonTextRegions = [];
    let lineSeq = 0;
    let curRegion = null;

    const flushRegion = () => {
      if (curRegion && curRegion.lines.length) {
        regions.push(curRegion);
      }
      curRegion = null;
    };

    const ensureRegion = (type, extra) => {
      if (!curRegion || curRegion.type !== type) {
        flushRegion();
        curRegion = Object.assign({ type, handwritten: false, lines: [] }, extra || {});
      }
      return curRegion;
    };

    const pushLine = (type, text, extraLine, extraRegion) => {
      const clean = String(text || '');
      if (!clean.trim()) return;
      const reg = ensureRegion(type, extraRegion);
      lineSeq += 1;
      const ln = Object.assign(
        {
          id: `${tag}_l${lineSeq}`,
          text: clean,
          bbox: null,
          src: 'custom-md',
          uncertain: false,
        },
        extraLine || {}
      );
      reg.lines.push(ln);
      lines.push(ln);
    };

    let inCodeFence = false;
    let inHtmlComment = false;

    for (let i = 0; i < end; i++) {
      const raw = rawLines[i];
      const trimmed = raw.trim();

      if (inHtmlComment) {
        if (trimmed.includes('-->')) inHtmlComment = false;
        continue;
      }
      if (!inCodeFence && trimmed.startsWith('<!--')) {
        if (!trimmed.includes('-->')) inHtmlComment = true;
        continue;
      }

      if (/^```|^~~~/.test(trimmed)) {
        inCodeFence = !inCodeFence;
        flushRegion();
        continue;
      }
      if (inCodeFence) {
        if (trimmed) pushLine('paragraph', trimmed);
        continue;
      }

      if (!trimmed) {
        flushRegion();
        continue;
      }

      if (HR_RE.test(trimmed)) {
        flushRegion();
        continue;
      }

      // Non-text annotation bbox (e.g. [Image bbox=951,1447,1306,1845])
      const nt = trimmed.match(NON_TEXT_RE);
      if (nt) {
        const x0 = parseInt(nt[2], 10);
        const y0 = parseInt(nt[3], 10);
        const x1 = parseInt(nt[4], 10);
        const y1 = parseInt(nt[5], 10);
        if (x1 > x0 && y1 > y0) {
          nonTextRegions.push({
            kind: nt[1].toLowerCase(),
            bbox: [x0, y0, x1 - x0, y1 - y0],
            x0,
            y0,
            x1,
            y1,
          });
        }
        flushRegion();
        continue;
      }

      // HTML <table> block (single-line or multi-line; stop at blank line or separator if unclosed)
      if (/^<table\b/i.test(trimmed)) {
        flushRegion();
        const buf = [raw];
        while (!/<\/table>/i.test(buf[buf.length - 1]) && i + 1 < end) {
          const nextTrim = rawLines[i + 1].trim();
          if (!nextTrim || HR_RE.test(nextTrim) || NON_TEXT_RE.test(nextTrim)) break;
          i += 1;
          buf.push(rawLines[i]);
        }
        const parsedTable = parseHtmlTableBlock(buf.join('\n'));
        if (parsedTable.rows.length) {
          const tableReg = {
            type: 'table',
            handwritten: false,
            maxCols: parsedTable.maxCols,
            lines: [],
          };
          for (let r = 0; r < parsedTable.rows.length; r++) {
            const row = parsedTable.rows[r];
            lineSeq += 1;
            const ln = {
              id: `${tag}_l${lineSeq}`,
              text: row.text,
              cells: row.cells,
              maxCols: parsedTable.maxCols,
              isTableRow: true,
              bbox: null,
              src: 'custom-md',
              uncertain: false,
            };
            tableReg.lines.push(ln);
            lines.push(ln);
          }
          regions.push(tableReg);
        }
        continue;
      }

      // Markdown pipe table
      if (
        isMarkdownPipeRow(trimmed) &&
        i + 1 < end &&
        isMarkdownPipeDivider(rawLines[i + 1])
      ) {
        flushRegion();
        const tblLines = [raw, rawLines[i + 1]];
        i += 1;
        while (i + 1 < end && isMarkdownPipeRow(rawLines[i + 1])) {
          i += 1;
          tblLines.push(rawLines[i]);
        }
        const parsedTable = parseMarkdownPipeTable(tblLines);
        if (parsedTable.rows.length) {
          const tableReg = {
            type: 'table',
            handwritten: false,
            maxCols: parsedTable.maxCols,
            lines: [],
          };
          for (let r = 0; r < parsedTable.rows.length; r++) {
            const row = parsedTable.rows[r];
            lineSeq += 1;
            const ln = {
              id: `${tag}_l${lineSeq}`,
              text: row.text,
              cells: row.cells,
              maxCols: parsedTable.maxCols,
              isTableRow: true,
              bbox: null,
              src: 'custom-md',
              uncertain: false,
            };
            tableReg.lines.push(ln);
            lines.push(ln);
          }
          regions.push(tableReg);
        }
        continue;
      }

      // Standalone display math block $$ ... $$ (single-line or multi-line)
      if (trimmed.startsWith('$$')) {
        flushRegion();
        let mathBody = trimmed.slice(2);
        if (mathBody.endsWith('$$') && mathBody.length >= 2) {
          mathBody = mathBody.slice(0, -2);
        } else {
          const parts = [mathBody];
          while (i + 1 < end) {
            i += 1;
            const nxt = rawLines[i].trim();
            if (nxt.endsWith('$$')) {
              parts.push(nxt.slice(0, -2));
              break;
            }
            parts.push(nxt);
          }
          mathBody = parts.join('\n');
        }
        const mathLines = mathBody
          .split(/\\\\|\n/)
          .map((seg) => cleanLatexExpr(seg))
          .filter(Boolean);
        for (let m = 0; m < mathLines.length; m++) {
          pushLine('paragraph', mathLines[m]);
        }
        flushRegion();
        continue;
      }

      // Markdown heading inside page body (e.g. ### Chapter 1)
      const hMatch = trimmed.match(/^(#{1,6})\s+(.+?)\s*#*$/);
      if (hMatch) {
        flushRegion();
        const headingText = cleanInlineMarkdown(hMatch[2]);
        if (headingText) {
          pushLine('heading', headingText);
          flushRegion();
        }
        continue;
      }

      // Blockquote line (e.g. > കോഴ്സ് സവിശേഷത)
      if (/^>\s*/.test(trimmed)) {
        const bqText = cleanInlineMarkdown(trimmed.replace(/^>+\s*/, ''));
        if (bqText) pushLine('paragraph', bqText);
        continue;
      }

      // Bullet or numbered list line
      const bulletMatch = trimmed.match(/^(?:[-*+]\s+|(\d+[.)])\s+)(.+)$/);
      if (bulletMatch) {
        const prefix = bulletMatch[1] ? `${bulletMatch[1]} ` : '• ';
        const itemText = cleanInlineMarkdown(bulletMatch[2]);
        if (itemText) pushLine('list', prefix + itemText);
        continue;
      }

      // Regular physical line of printed text
      const cleanLine = cleanInlineMarkdown(trimmed);
      if (cleanLine) {
        pushLine('paragraph', cleanLine);
      }
    }

    flushRegion();

    return {
      pageNum,
      pageTag: tag,
      regions,
      lines,
      nonTextRegions,
      isBlank: lines.length === 0,
    };
  }

  function extractBookMetaFromComments(headerText) {
    let sourceRun = '';
    let totalDeclaredPages = 0;
    const commentRe = /<!--([\s\S]*?)-->/g;
    let m;
    while ((m = commentRe.exec(headerText)) !== null) {
      const body = m[1];
      if (!sourceRun) {
        const runM = body.match(/source\s+run\s*:\s*([^\s(,\n]+)/i);
        if (runM) sourceRun = runM[1].trim();
      }
      if (!totalDeclaredPages) {
        const pgM = body.match(/\bpages\s*:\s*(\d+)/i);
        if (pgM) totalDeclaredPages = parseInt(pgM[1], 10) || 0;
      }
    }
    return { sourceRun, totalDeclaredPages };
  }

  function stripYamlFrontmatter(text) {
    if (!text.startsWith('---\n')) return { body: text, meta: {} };
    const lines = text.split('\n');
    let closeIdx = -1;
    for (let i = 1; i < Math.min(lines.length, 35); i++) {
      if (lines[i].trim() === '---' || lines[i].trim() === '...') {
        closeIdx = i;
        break;
      }
    }
    if (closeIdx < 0) return { body: text, meta: {} };
    const fmLines = lines.slice(1, closeIdx);
    const kvCount = fmLines.filter((l) => /^[a-zA-Z0-9_-]+\s*:/.test(l.trim())).length;
    if (kvCount === 0) return { body: text, meta: {} };
    const meta = {};
    for (let i = 0; i < fmLines.length; i++) {
      const kv = fmLines[i].match(/^([a-zA-Z0-9_-]+)\s*:\s*(.+)$/);
      if (kv) meta[kv[1].toLowerCase()] = kv[2].trim().replace(/^["']|["']$/g, '');
    }
    return { body: lines.slice(closeIdx + 1).join('\n'), meta };
  }

  function inferBookCanvasDims(pagesMap) {
    let maxX = 0;
    let maxY = 0;
    let largeCount = 0;
    pagesMap.forEach((pg) => {
      const nts = pg.nonTextRegions || [];
      for (let i = 0; i < nts.length; i++) {
        const r = nts[i];
        if (r.x1 > maxX) maxX = r.x1;
        if (r.y1 > maxY) maxY = r.y1;
        if (r.x1 - r.x0 > 700 && r.y1 - r.y0 > 900) largeCount++;
      }
    });
    if (maxX >= 400 && maxY >= 600 && largeCount >= 1) {
      return { width: maxX, height: maxY };
    }
    return { width: 0, height: 0 };
  }

  function parseSingleBookSection(sectionText, fallbackTitle, fmMeta) {
    const rawLines = sectionText.split('\n');
    let title = fallbackTitle || (fmMeta && fmMeta.title) || '';
    let firstContentLine = 0;

    // Leading book heading `# <slug>` (when not itself a `# Page N` marker)
    for (let i = 0; i < Math.min(rawLines.length, 6); i++) {
      const t = rawLines[i].trim();
      if (!t) continue;
      if (BOOK_HEADING_RE.test(t) && !PAGE_HEADING_RE.test(t)) {
        title = t.replace(/^#\s+/, '').trim();
        firstContentLine = i + 1;
      }
      break;
    }

    // Scan for explicit page headers (Strategy 1: `## Page N`, Strategy 2: `<!-- page: N -->` / `<pb>` / `[Page N]`)
    const pageStarts = [];
    let inFence = false;
    let inComment = false;
    for (let i = firstContentLine; i < rawLines.length; i++) {
      const t = rawLines[i].trim();
      if (/^```|^~~~/.test(t)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      if (inComment) {
        if (t.includes('-->')) inComment = false;
        continue;
      }
      const hm = t.match(PAGE_HEADING_RE);
      if (hm) {
        pageStarts.push({
          lineIdx: i,
          pageNum: parseInt(hm[1], 10),
          declaredTotal: hm[2] ? parseInt(hm[2], 10) : 0,
          pageTag: hm[3] ? hm[3].trim() : '',
          kind: 'heading',
        });
        continue;
      }
      const cm = t.match(HTML_PAGE_COMMENT_RE);
      if (cm) {
        pageStarts.push({
          lineIdx: i,
          pageNum: parseInt(cm[1], 10),
          declaredTotal: 0,
          pageTag: '',
          kind: 'marker',
        });
        continue;
      }
      if (t.startsWith('<!--')) {
        if (!t.includes('-->')) inComment = true;
        continue;
      }
      const pb = t.match(PB_TAG_RE) || t.match(BRACKET_PAGE_RE);
      if (pb) {
        pageStarts.push({
          lineIdx: i,
          pageNum: parseInt(pb[1], 10),
          declaredTotal: 0,
          pageTag: '',
          kind: 'marker',
        });
      }
    }

    const preambleEnd = pageStarts.length ? pageStarts[0].lineIdx : Math.min(rawLines.length, 30);
    const preambleText = rawLines.slice(0, preambleEnd).join('\n');
    const commentMeta = extractBookMetaFromComments(preambleText);
    let sourceRun = commentMeta.sourceRun || (fmMeta && (fmMeta.source_run || fmMeta.run || fmMeta.source)) || '';
    let totalDeclaredPages = commentMeta.totalDeclaredPages || 0;

    const pages = new Map();
    let isSinglePage = false;

    if (pageStarts.length > 0) {
      for (let p = 0; p < pageStarts.length; p++) {
        const st = pageStarts[p];
        if (st.declaredTotal > totalDeclaredPages) totalDeclaredPages = st.declaredTotal;
        const bodyStart = st.lineIdx + 1;
        const bodyEnd = p + 1 < pageStarts.length ? pageStarts[p + 1].lineIdx : rawLines.length;
        const bodySlice = rawLines.slice(bodyStart, bodyEnd).join('\n');
        const parsedPg = parsePageMarkdownBody(bodySlice, st.pageNum, st.pageTag);
        if (pages.has(st.pageNum)) {
          // Rare duplicate page number: append lines to existing page cleanly
          const prev = pages.get(st.pageNum);
          prev.regions.push(...parsedPg.regions);
          prev.lines.push(...parsedPg.lines);
          prev.nonTextRegions.push(...parsedPg.nonTextRegions);
          prev.isBlank = prev.lines.length === 0;
        } else {
          pages.set(st.pageNum, parsedPg);
        }
      }
    } else if (sectionText.includes('\f')) {
      // Strategy 3: Form-feed page breaks
      const bodyStr = rawLines.slice(firstContentLine).join('\n');
      const chunks = bodyStr.split('\f');
      for (let c = 0; c < chunks.length; c++) {
        const pgNum = c + 1;
        pages.set(pgNum, parsePageMarkdownBody(chunks[c], pgNum, ''));
      }
      isSinglePage = chunks.length === 1;
    } else {
      // Strategy 4: Multiple standalone `---` page dividers (when >= 2 dividers separate chunks)
      const bodyLines = rawLines.slice(firstContentLine);
      const hrIndices = [];
      let fence = false;
      for (let i = 0; i < bodyLines.length; i++) {
        const t = bodyLines[i].trim();
        if (/^```|^~~~/.test(t)) {
          fence = !fence;
          continue;
        }
        if (!fence && HR_RE.test(t)) hrIndices.push(i);
      }
      if (hrIndices.length >= 2) {
        const chunks = [];
        let prevIdx = 0;
        for (let k = 0; k < hrIndices.length; k++) {
          chunks.push(bodyLines.slice(prevIdx, hrIndices[k]).join('\n'));
          prevIdx = hrIndices[k] + 1;
        }
        const tail = bodyLines.slice(prevIdx).join('\n');
        if (tail.trim()) chunks.push(tail);
        for (let c = 0; c < chunks.length; c++) {
          const pgNum = c + 1;
          pages.set(pgNum, parsePageMarkdownBody(chunks[c], pgNum, ''));
        }
      } else {
        // Strategy 5: Single-page Markdown document
        isSinglePage = true;
        const bodySlice = rawLines.slice(firstContentLine).join('\n');
        pages.set(1, parsePageMarkdownBody(bodySlice, 1, ''));
      }
    }

    const pageNumbers = Array.from(pages.keys()).sort((a, b) => a - b);
    let nonEmptyPageCount = 0;
    let totalLineCount = 0;
    for (let i = 0; i < pageNumbers.length; i++) {
      const pg = pages.get(pageNumbers[i]);
      if (pg && pg.lines.length > 0) {
        nonEmptyPageCount += 1;
        totalLineCount += pg.lines.length;
      }
    }

    const dims = inferBookCanvasDims(pages);
    const slug = normalizeBookKey(title);

    return {
      title: title || fallbackTitle || 'Custom Markdown OCR',
      slug,
      sourceRun,
      totalDeclaredPages: totalDeclaredPages || (pageNumbers.length ? pageNumbers[pageNumbers.length - 1] : 0),
      pages,
      pageNumbers,
      nonEmptyPageCount,
      totalLineCount,
      isSinglePage,
      inferredWidth: dims.width,
      inferredHeight: dims.height,
    };
  }

  function normalizeBookKey(str) {
    return String(str || '')
      .toLowerCase()
      .replace(/\.md$|\.markdown$|\.txt$/i, '')
      .replace(/^(?:oldfont|newfont|print|scan|book|ocr)[_-]+/i, '')
      .replace(/[^a-z0-9]+/g, '');
  }

  /**
   * Parses a Markdown OCR file (single-book or concatenated multi-book) into structured
   * book/page/region/line records ready for scan alignment.
   */
  function parseMarkdownOcr(rawText, opts) {
    const clean = String(rawText || '')
      .replace(/^\uFEFF/, '')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n');
    const stripped = stripYamlFrontmatter(clean);
    const text = stripped.body;
    const fallbackTitle = (opts && opts.fileName) || (opts && opts.label) || '';

    // Check if the file concatenates multiple `# <book>` sections that each have `## Page N` headers
    const lines = text.split('\n');
    const bookStarts = [];
    let inFence = false;
    for (let i = 0; i < lines.length; i++) {
      const t = lines[i].trim();
      if (/^```|^~~~/.test(t)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      if (BOOK_HEADING_RE.test(t) && !PAGE_HEADING_RE.test(t)) {
        // Verify this `#` heading is followed by a `## Page` heading before any other `#` heading
        for (let j = i + 1; j < Math.min(lines.length, i + 40); j++) {
          const tj = lines[j].trim();
          if (PAGE_HEADING_RE.test(tj)) {
            bookStarts.push(i);
            break;
          }
          if (BOOK_HEADING_RE.test(tj)) break;
        }
      }
    }

    const books = [];
    if (bookStarts.length >= 2) {
      for (let b = 0; b < bookStarts.length; b++) {
        const sIdx = bookStarts[b];
        const eIdx = b + 1 < bookStarts.length ? bookStarts[b + 1] : lines.length;
        books.push(parseSingleBookSection(lines.slice(sIdx, eIdx).join('\n'), fallbackTitle, stripped.meta));
      }
    } else {
      books.push(parseSingleBookSection(text, fallbackTitle, stripped.meta));
    }

    return {
      books,
      defaultBookIdx: pickMatchingBookIndex(books, opts),
    };
  }

  function pickMatchingBookIndex(books, opts) {
    if (!books || books.length <= 1) return 0;
    const targetSlug = normalizeBookKey((opts && opts.matchSlug) || '');
    const targetTitle = normalizeBookKey((opts && opts.matchTitle) || '');
    if (!targetSlug && !targetTitle) return 0;

    let bestIdx = 0;
    let bestScore = 0;
    for (let i = 0; i < books.length; i++) {
      const k = books[i].slug;
      if (!k) continue;
      let score = 0;
      if (targetSlug && k === targetSlug) score = 100;
      else if (targetSlug && (k.includes(targetSlug) || targetSlug.includes(k))) score = 75;
      else if (targetTitle && (k.includes(targetTitle) || targetTitle.includes(k))) score = 60;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  // -------------------------------------------------------------------------
  // Tier 2: Visual text-line band detection directly from scan grayscale pixels
  // -------------------------------------------------------------------------

  /**
   * Detects visual text-line bands `[x, y, w, h]` from a grayscale scan pixel buffer.
   * Uses contrast-adaptive local-paper estimation (robust to yellowed paper and reverse-side
   * bleed-through), coarse-to-fine skew estimation (-3.5 to +3.5 deg), 1D autocorrelation
   * line-pitch estimation, pitch-guided valley splitting for touching lines, and optional
   * 2-column gutter detection.
   */
  function detectScanTextBandsFromGray(gray, width, height, opts) {
    const w = Number(width) || 0;
    const h = Number(height) || 0;
    if (!gray || w < 32 || h < 32 || gray.length < w * h) {
      return { width: w, height: h, single: [], twoCol: null, skewDeg: 0, pitch: 0 };
    }

    // 1. Global interior ink/paper contrast stats (rejects reverse-side bleed-through)
    const gHist = new Uint32Array(256);
    let gCnt = 0;
    const gX0 = Math.floor(w * 0.06);
    const gX1 = Math.ceil(w * 0.94);
    const gY0 = Math.floor(h * 0.06);
    const gY1 = Math.ceil(h * 0.94);
    const gStepY = Math.max(1, Math.floor((gY1 - gY0) / 140));
    const gStepX = Math.max(1, Math.floor((gX1 - gX0) / 140));
    for (let y = gY0; y < gY1; y += gStepY) {
      const off = y * w;
      for (let x = gX0; x < gX1; x += gStepX) {
        gHist[gray[off + x]]++;
        gCnt++;
      }
    }
    const percentileFromHist = (histArr, total, frac, fallback) => {
      if (!total) return fallback;
      const target = Math.floor(total * frac);
      let acc = 0;
      for (let v = 0; v < 256; v++) {
        acc += histArr[v];
        if (acc >= target) return v;
      }
      return fallback;
    };
    const p05Global = percentileFromHist(gHist, gCnt, 0.05, 55);
    const p82Global = percentileFromHist(gHist, gCnt, 0.82, 220);
    const globalDelta = Math.max(34, Math.min(68, Math.round((p82Global - p05Global) * 0.44)));

    // 2. Coarse local paper background (82nd percentile per cell on an ~8x12 grid)
    const gxN = Math.max(4, Math.min(10, Math.round(w / 72)));
    const gyN = Math.max(4, Math.min(14, Math.round(h / 72)));
    const cellW = w / gxN;
    const cellH = h / gyN;
    const cellBg = new Uint8Array(gxN * gyN);
    const hist = new Uint32Array(256);

    for (let cy = 0; cy < gyN; cy++) {
      const y0 = Math.floor(cy * cellH);
      const y1 = Math.min(h, Math.ceil((cy + 1) * cellH));
      for (let cx = 0; cx < gxN; cx++) {
        const x0 = Math.floor(cx * cellW);
        const x1 = Math.min(w, Math.ceil((cx + 1) * cellW));
        hist.fill(0);
        let cnt = 0;
        const stepY = Math.max(1, Math.floor((y1 - y0) / 18));
        const stepX = Math.max(1, Math.floor((x1 - x0) / 18));
        for (let y = y0; y < y1; y += stepY) {
          const rowOff = y * w;
          for (let x = x0; x < x1; x += stepX) {
            hist[gray[rowOff + x]]++;
            cnt++;
          }
        }
        const p82 = percentileFromHist(hist, cnt, 0.82, 220);
        cellBg[cy * gxN + cx] = Math.max(115, p82);
      }
    }

    // 3. Build binary ink mask (1 = foreground ink, 0 = paper / bleed-through / excluded)
    const ink = new Uint8Array(w * h);
    const excludePx = [];
    const rawEx = (opts && opts.excludeRects) || [];
    for (let i = 0; i < rawEx.length; i++) {
      const r = rawEx[i];
      if (!r || r.length < 4) continue;
      const ex0 = Math.max(0, Math.floor(r[0] * w));
      const ey0 = Math.max(0, Math.floor(r[1] * h));
      const ex1 = Math.min(w, Math.ceil(r[2] * w));
      const ey1 = Math.min(h, Math.ceil(r[3] * h));
      // Ignore full-page background photo wrappers (>88% area) so cover text stays detectable
      if ((ex1 - ex0) * (ey1 - ey0) > w * h * 0.88) continue;
      if (ex1 > ex0 && ey1 > ey0) excludePx.push([ex0, ey0, ex1, ey1]);
    }

    for (let y = 0; y < h; y++) {
      const cy = Math.min(gyN - 1, Math.floor(y / cellH));
      const rowOff = y * w;
      for (let x = 0; x < w; x++) {
        const cx = Math.min(gxN - 1, Math.floor(x / cellW));
        const bg = cellBg[cy * gxN + cx];
        const px = gray[rowOff + x];
        const delta = Math.max(34, Math.min(68, Math.max(Math.round(globalDelta * 0.85), Math.round(bg * 0.24))));
        if (px < 212 && bg - px >= delta) {
          ink[rowOff + x] = 1;
        }
      }
    }

    // Mask out explicit non-text regions (images/diagrams/charts)
    for (let e = 0; e < excludePx.length; e++) {
      const [ex0, ey0, ex1, ey1] = excludePx[e];
      for (let y = ey0; y < ey1; y++) {
        ink.fill(0, y * w + ex0, y * w + ex1);
      }
    }

    // Trim continuous dark scanner edge frames (within outer 5.5% on each side)
    const maxEdgeX = Math.floor(w * 0.055);
    const maxEdgeY = Math.floor(h * 0.045);
    let leftMargin = 0;
    while (leftMargin < maxEdgeX) {
      let dark = 0;
      for (let y = maxEdgeY; y < h - maxEdgeY; y += 2) {
        if (ink[y * w + leftMargin]) dark++;
      }
      if (dark > (h - 2 * maxEdgeY) * 0.28) leftMargin++;
      else break;
    }
    let rightMargin = w;
    while (rightMargin > w - maxEdgeX) {
      let dark = 0;
      for (let y = maxEdgeY; y < h - maxEdgeY; y += 2) {
        if (ink[y * w + (rightMargin - 1)]) dark++;
      }
      if (dark > (h - 2 * maxEdgeY) * 0.28) rightMargin--;
      else break;
    }
    let topMargin = 0;
    while (topMargin < maxEdgeY) {
      let dark = 0;
      for (let x = leftMargin; x < rightMargin; x += 2) {
        if (ink[topMargin * w + x]) dark++;
      }
      if (dark > (rightMargin - leftMargin) * 0.28) topMargin++;
      else break;
    }
    let bottomMargin = h;
    while (bottomMargin > h - maxEdgeY) {
      let dark = 0;
      for (let x = leftMargin; x < rightMargin; x += 2) {
        if (ink[(bottomMargin - 1) * w + x]) dark++;
      }
      if (dark > (rightMargin - leftMargin) * 0.28) bottomMargin--;
      else break;
    }

    // Keep slight safety inset from scanner edge
    const clipX0 = Math.max(Math.floor(w * 0.015), leftMargin + (leftMargin > 0 ? 3 : 0));
    const clipX1 = Math.min(Math.ceil(w * 0.985), rightMargin - (rightMargin < w ? 3 : 0));
    const clipY0 = Math.max(Math.floor(h * 0.01), topMargin + (topMargin > 0 ? 3 : 0));
    const clipY1 = Math.min(Math.ceil(h * 0.99), bottomMargin - (bottomMargin < h ? 3 : 0));
    if (clipX1 - clipX0 < 20 || clipY1 - clipY0 < 20) {
      return { width: w, height: h, single: [], twoCol: null, skewDeg: 0, pitch: 0 };
    }

    const computeDeskewedProj = (rx0, rx1, ry0, ry1, deg, stepX, stepY) => {
      const spanH = ry1 - ry0;
      const sx = stepX || 1;
      const sy = stepY || 1;
      const proj = new Float32Array(spanH);
      const slope = Math.tan((deg * Math.PI) / 180);
      const cx = (rx0 + rx1) * 0.5;
      const spanW = rx1 - rx0;
      const shifts = new Int16Array(Math.ceil(spanW / sx));
      for (let i = 0, x = rx0; x < rx1; x += sx, i++) {
        shifts[i] = Math.round((x - cx) * slope);
      }
      for (let dy = 0; dy < spanH; dy += sy) {
        const rowOff = (ry0 + dy) * w;
        for (let i = 0, x = rx0; x < rx1; x += sx, i++) {
          if (ink[rowOff + x]) {
            const targetY = dy + shifts[i];
            if (targetY >= 0 && targetY < spanH) proj[targetY] += 1;
          }
        }
      }
      return proj;
    };

    const scoreProjectionSharpness = (proj) => {
      const n = proj.length;
      if (n < 4) return 0;
      let sum = 0;
      let diffSq = 0;
      for (let i = 0; i < n; i++) {
        sum += proj[i];
        if (i > 0) {
          const d = proj[i] - proj[i - 1];
          diffSq += d * d;
        }
      }
      const mean = sum / n;
      let vSum = 0;
      for (let i = 0; i < n; i++) {
        const d = proj[i] - mean;
        vSum += d * d;
      }
      return diffSq + 0.5 * (vSum / n);
    };

    const estimateLinePitch = (smooth) => {
      const n = smooth.length;
      const minLag = Math.max(8, Math.round(n * 0.013));
      const maxLag = Math.min(Math.floor(n / 3), Math.max(minLag + 8, Math.round(n * 0.14)));
      if (maxLag <= minLag + 2) return { pitch: 0, confident: false };

      let mean = 0;
      for (let i = 0; i < n; i++) mean += smooth[i];
      mean /= n;
      const centered = new Float32Array(n);
      let ac0 = 0;
      for (let i = 0; i < n; i++) {
        const c = smooth[i] - mean;
        centered[i] = c;
        ac0 += c * c;
      }
      if (ac0 <= 1) return { pitch: 0, confident: false };

      const len = maxLag - minLag + 1;
      const ac = new Float32Array(len);
      for (let k = 0; k < len; k++) {
        const lag = minLag + k;
        let dot = 0;
        for (let i = 0; i < n - lag; i++) dot += centered[i] * centered[i + lag];
        ac[k] = dot / ac0;
      }

      // Find first strong local maximum after an initial trough (or negative dip)
      let seenTrough = ac[0] <= 0.1;
      let bestLag = 0;
      let bestVal = -1;
      for (let k = 1; k < len - 1; k++) {
        if (!seenTrough && (ac[k] < 0 || (ac[k] < ac[k - 1] && ac[k] <= ac[k + 1]))) {
          seenTrough = true;
        }
        if (seenTrough && ac[k] > ac[k - 1] && ac[k] >= ac[k + 1]) {
          if (ac[k] > bestVal) {
            bestVal = ac[k];
            bestLag = minLag + k;
          }
          if (ac[k] >= 0.22) break;
        }
      }
      if (bestLag > 0 && bestVal >= 0.16) {
        return { pitch: bestLag, confident: true };
      }
      return { pitch: 0, confident: false };
    };

    const extractBandsInXRange = (rx0, rx1, ry0, ry1, forcedSkewDeg) => {
      const spanW = rx1 - rx0;
      const spanH = ry1 - ry0;
      if (spanW < 16 || spanH < 16) return { bands: [], skewDeg: 0, pitch: 0 };

      // 4a. Coarse-to-fine skew search (-3.5 to +3.5 deg)
      let bestDeg = 0;
      if (typeof forcedSkewDeg === 'number' && Number.isFinite(forcedSkewDeg)) {
        bestDeg = forcedSkewDeg;
      } else {
        const stepX = spanW > 240 ? 3 : spanW > 120 ? 2 : 1;
        let bestSc = -1;
        for (let d = -3.5; d <= 3.51; d += 0.5) {
          const sc = scoreProjectionSharpness(computeDeskewedProj(rx0, rx1, ry0, ry1, d, stepX, 1));
          if (sc > bestSc) {
            bestSc = sc;
            bestDeg = d;
          }
        }
        const fineStart = Math.max(-3.75, bestDeg - 0.5);
        const fineEnd = Math.min(3.75, bestDeg + 0.5);
        for (let d = fineStart; d <= fineEnd + 0.001; d += 0.125) {
          const sc = scoreProjectionSharpness(computeDeskewedProj(rx0, rx1, ry0, ry1, d, stepX, 1));
          if (sc > bestSc) {
            bestSc = sc;
            bestDeg = d;
          }
        }
      }

      // 4b. Full-resolution deskewed projection & light smoothing
      const rowCounts = computeDeskewedProj(rx0, rx1, ry0, ry1, bestDeg, 1, 1);
      const smooth = new Float32Array(spanH);
      for (let dy = 0; dy < spanH; dy++) {
        const prev = dy > 0 ? rowCounts[dy - 1] : rowCounts[dy];
        const next = dy + 1 < spanH ? rowCounts[dy + 1] : rowCounts[dy];
        smooth[dy] = prev * 0.2 + rowCounts[dy] * 0.6 + next * 0.2;
      }

      // 4c. Adaptive row threshold + autocorrelation line pitch
      const nonZero = [];
      for (let dy = 0; dy < spanH; dy++) {
        if (smooth[dy] >= 3) nonZero.push(smooth[dy]);
      }
      if (!nonZero.length) return { bands: [], skewDeg: bestDeg, pitch: 0 };
      nonZero.sort((a, b) => a - b);
      const peakRef = nonZero[Math.min(nonZero.length - 1, Math.floor(nonZero.length * 0.9))];
      const rowThresh = Math.max(3, Math.min(spanW * 0.03, peakRef * 0.08));

      const rawRuns = [];
      let inRun = false;
      let runStart = 0;
      for (let dy = 0; dy < spanH; dy++) {
        if (smooth[dy] >= rowThresh) {
          if (!inRun) {
            inRun = true;
            runStart = dy;
          }
        } else if (inRun) {
          rawRuns.push([runStart, dy]);
          inRun = false;
        }
      }
      if (inRun) rawRuns.push([runStart, spanH]);
      if (!rawRuns.length) return { bands: [], skewDeg: bestDeg, pitch: 0 };

      const pitchEst = estimateLinePitch(smooth);
      const validRunHs = rawRuns
        .map((r) => r[1] - r[0])
        .filter((bh) => bh >= Math.max(4, Math.round(spanH * 0.006)) && bh <= spanH * 0.14)
        .sort((a, b) => a - b);
      const medRunH = validRunHs.length
        ? validRunHs[validRunHs.length >> 1]
        : Math.max(10, Math.round(spanH * 0.025));
      const estPitch = pitchEst.confident ? pitchEst.pitch : Math.max(8, Math.round(medRunH * 1.25));

      // 4d. Pitch-guided valley splitting (splits merged paragraphs of any height cleanly!)
      const splitRuns = [];
      const splitTrigger = pitchEst.confident ? estPitch * 1.42 : medRunH * 1.95;
      for (let i = 0; i < rawRuns.length; i++) {
        const [a, b] = rawRuns[i];
        if (b - a <= splitTrigger || estPitch < 7) {
          splitRuns.push([a, b]);
          continue;
        }
        let cur = a;
        const minTail = Math.max(4, Math.round(estPitch * 0.42));
        while (b - cur > splitTrigger) {
          const lo = Math.round(cur + estPitch * 0.62);
          const hi = Math.min(b - minTail, Math.round(cur + estPitch * 1.42));
          if (hi <= lo) break;
          let bestIdx = lo;
          let bestVal = smooth[lo];
          for (let y = lo + 1; y <= hi; y++) {
            if (smooth[y] < bestVal) {
              bestVal = smooth[y];
              bestIdx = y;
            }
          }
          // When autocorrelation is weak (e.g. a large cover title), require a real valley dip
          if (!pitchEst.confident) {
            let lPeak = 0;
            for (let k = cur; k < bestIdx; k++) if (smooth[k] > lPeak) lPeak = smooth[k];
            let rPeak = 0;
            for (let k = bestIdx + 1; k <= Math.min(b - 1, bestIdx + estPitch); k++) {
              if (smooth[k] > rPeak) rPeak = smooth[k];
            }
            if (bestVal > Math.min(lPeak, rPeak) * 0.4) break;
          }
          // Trim trailing near-zero valley rows around the cut
          let leftEnd = bestIdx;
          while (leftEnd > cur + 3 && smooth[leftEnd - 1] <= bestVal * 1.15 && smooth[leftEnd - 1] <= peakRef * 0.14) {
            leftEnd--;
          }
          splitRuns.push([cur, leftEnd]);
          let nextStart = bestIdx + 1;
          while (nextStart < b - 3 && smooth[nextStart] <= bestVal * 1.15 && smooth[nextStart] <= peakRef * 0.14) {
            nextStart++;
          }
          cur = nextStart;
        }
        if (b - cur >= Math.max(3, Math.round(estPitch * 0.24))) {
          splitRuns.push([cur, b]);
        }
      }

      // 4e. Merge tiny floating diacritic/vowel-mark fragments into closer adjacent line band
      const merged = [];
      for (let i = 0; i < splitRuns.length; i++) {
        const cur = splitRuns[i];
        const curH = cur[1] - cur[0];
        if (merged.length > 0) {
          const prev = merged[merged.length - 1];
          const prevH = prev[1] - prev[0];
          const gap = cur[0] - prev[1];
          const smallFrag = curH < estPitch * 0.36 || prevH < estPitch * 0.36;
          if (
            smallFrag &&
            gap <= Math.max(2, Math.round(estPitch * 0.45)) &&
            cur[1] - prev[0] <= estPitch * 1.38
          ) {
            prev[1] = cur[1];
            continue;
          }
        }
        merged.push([cur[0], cur[1]]);
      }

      // 4f. Measure deskewed horizontal bounds and trim isolated margin speckles
      const bands = [];
      const slope = Math.tan((bestDeg * Math.PI) / 180);
      const cx = (rx0 + rx1) * 0.5;
      const minBandH = Math.max(3, Math.round(Math.min(h * 0.005, estPitch * 0.28)));
      const maxBandH = Math.max(Math.round(estPitch * 2.4), Math.round(h * 0.18));

      for (let i = 0; i < merged.length; i++) {
        const sy0 = merged[i][0];
        const sy1 = merged[i][1];
        const bh = sy1 - sy0;
        if (bh < minBandH || bh > maxBandH) continue;

        let totalInk = 0;
        const colCounts = new Uint16Array(spanW);
        for (let dx = 0; dx < spanW; dx++) {
          const x = rx0 + dx;
          const shift = Math.round((x - cx) * slope);
          const y0 = Math.max(ry0, ry0 + sy0 - shift);
          const y1 = Math.min(ry1, ry0 + sy1 - shift);
          let c = 0;
          for (let y = y0; y < y1; y++) c += ink[y * w + x];
          colCounts[dx] = c;
          totalInk += c;
        }
        if (totalInk < Math.max(10, Math.round(bh * 1.4))) continue;

        // Skip very solid horizontal decorative rules/bars
        let activeCols = 0;
        for (let dx = 0; dx < spanW; dx++) if (colCounts[dx] > 0) activeCols++;
        if (
          bh <= Math.max(4, estPitch * 0.3) &&
          activeCols > spanW * 0.55 &&
          totalInk / (activeCols * bh) > 0.65
        ) {
          continue;
        }

        // Trim isolated 1% edge dust
        const trimInk = Math.max(1, Math.floor(totalInk * 0.01));
        let acc = 0;
        let dx0 = 0;
        for (let dx = 0; dx < spanW; dx++) {
          acc += colCounts[dx];
          if (acc >= trimInk) {
            dx0 = dx;
            break;
          }
        }
        acc = 0;
        let dx1 = spanW;
        for (let dx = spanW - 1; dx >= 0; dx--) {
          acc += colCounts[dx];
          if (acc >= trimInk) {
            dx1 = dx + 1;
            break;
          }
        }

        // Also trim isolated tiny margin blotches separated by a wide white gap (> 1.6 * bh)
        const gapMin = Math.max(10, Math.round(bh * 1.6));
        const speckMax = Math.max(6, Math.floor(totalInk * 0.035));
        let islandInk = 0;
        let zeroRun = 0;
        for (let dx = dx0; dx < Math.min(dx1, dx0 + Math.round(spanW * 0.18)); dx++) {
          if (colCounts[dx] > 0) {
            if (zeroRun >= gapMin && islandInk > 0 && islandInk <= speckMax) {
              dx0 = dx;
              break;
            }
            islandInk += colCounts[dx];
            zeroRun = 0;
          } else {
            zeroRun++;
          }
        }
        islandInk = 0;
        zeroRun = 0;
        for (let dx = dx1 - 1; dx >= Math.max(dx0, dx1 - Math.round(spanW * 0.18)); dx--) {
          if (colCounts[dx] > 0) {
            if (zeroRun >= gapMin && islandInk > 0 && islandInk <= speckMax) {
              dx1 = dx + 1;
              break;
            }
            islandInk += colCounts[dx];
            zeroRun = 0;
          } else {
            zeroRun++;
          }
        }

        const x0 = rx0 + dx0;
        const x1 = rx0 + dx1;
        if (x1 - x0 < Math.max(6, bh * 0.4)) continue;

        // Map deskewed vertical band back to page coordinates at the band's horizontal midpoint
        const midShift = Math.round(((x0 + x1) * 0.5 - cx) * slope);
        const padX = Math.max(2, Math.round(bh * 0.22));
        const padY = Math.max(1, Math.round(bh * 0.12));
        const bx = Math.max(0, x0 - padX);
        const by = Math.max(0, ry0 + sy0 - midShift - padY);
        const bx1 = Math.min(w, x1 + padX);
        const by1 = Math.min(h, ry0 + sy1 - midShift + padY);
        if (by1 > by && bx1 > bx) {
          bands.push([bx, by, bx1 - bx, by1 - by]);
        }
      }

      return { bands, skewDeg: bestDeg, pitch: estPitch };
    };

    const singleRes = extractBandsInXRange(clipX0, clipX1, clipY0, clipY1);
    const single = singleRes.bands;

    // 5. Detect optional 2-column vertical gutter in the center 38%..62% band
    let twoCol = null;
    if (single.length >= 6) {
      const bodyY0 = Math.max(clipY0, Math.round(clipY0 + (clipY1 - clipY0) * 0.12));
      const bodyY1 = Math.min(clipY1, Math.round(clipY0 + (clipY1 - clipY0) * 0.9));
      const bodySpanH = Math.max(1, bodyY1 - bodyY0);
      const gxStart = Math.round(clipX0 + (clipX1 - clipX0) * 0.38);
      const gxEnd = Math.round(clipX0 + (clipX1 - clipX0) * 0.62);
      const slope = Math.tan((singleRes.skewDeg * Math.PI) / 180);
      const cyMid = (bodyY0 + bodyY1) * 0.5;

      let bestGutterStart = -1;
      let bestGutterLen = 0;
      let curStart = -1;
      const colEmptyThresh = Math.max(2, Math.round(bodySpanH * 0.012));
      for (let x = gxStart; x < gxEnd; x++) {
        let colInk = 0;
        for (let y = bodyY0; y < bodyY1; y++) {
          const sx = Math.round(x - (y - cyMid) * slope);
          if (sx >= clipX0 && sx < clipX1) colInk += ink[y * w + sx];
        }
        if (colInk <= colEmptyThresh) {
          if (curStart < 0) curStart = x;
        } else {
          if (curStart >= 0 && x - curStart > bestGutterLen) {
            bestGutterStart = curStart;
            bestGutterLen = x - curStart;
          }
          curStart = -1;
        }
      }
      if (curStart >= 0 && gxEnd - curStart > bestGutterLen) {
        bestGutterStart = curStart;
        bestGutterLen = gxEnd - curStart;
      }

      if (bestGutterLen >= Math.max(6, Math.round((clipX1 - clipX0) * 0.022))) {
        const splitX = Math.round(bestGutterStart + bestGutterLen / 2);
        const leftBands = extractBandsInXRange(clipX0, splitX, clipY0, clipY1, singleRes.skewDeg).bands;
        const rightBands = extractBandsInXRange(splitX, clipX1, clipY0, clipY1, singleRes.skewDeg).bands;
        if (leftBands.length >= 4 && rightBands.length >= 4) {
          twoCol = leftBands.concat(rightBands);
        }
      }
    }

    return {
      width: w,
      height: h,
      single,
      twoCol,
      skewDeg: Number(singleRes.skewDeg.toFixed(2)),
      pitch: singleRes.pitch,
    };
  }

  // -------------------------------------------------------------------------
  // Alignment helpers (Tier 1 OCR boxes, Tier 2 ink bands, Tier 3 proportional)
  // -------------------------------------------------------------------------

  function normForAlign(str) {
    return String(str || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\u200B-\u200F\uFEFF]/g, '')
      .replace(/[^\p{L}\p{N}]+/gu, '');
  }

  function lineSimilarity(a, b) {
    const na = normForAlign(a);
    const nb = normForAlign(b);
    if (!na || !nb) return 0;
    if (na === nb) return 1;

    // Character multiset overlap (works well even on 1-2 char lines and noisy OCR)
    const ca = new Map();
    for (let i = 0; i < na.length; i++) {
      const ch = na[i];
      ca.set(ch, (ca.get(ch) || 0) + 1);
    }
    let charHits = 0;
    for (let i = 0; i < nb.length; i++) {
      const ch = nb[i];
      const rem = ca.get(ch) || 0;
      if (rem > 0) {
        charHits++;
        ca.set(ch, rem - 1);
      }
    }
    const charDice = (2 * charHits) / (na.length + nb.length);
    if (na.length < 3 || nb.length < 3) return charDice;

    // Bigram Dice coefficient (captures character order)
    const ba = new Map();
    for (let i = 0; i < na.length - 1; i++) {
      const bg = na.slice(i, i + 2);
      ba.set(bg, (ba.get(bg) || 0) + 1);
    }
    let bgHits = 0;
    for (let i = 0; i < nb.length - 1; i++) {
      const bg = nb.slice(i, i + 2);
      const rem = ba.get(bg) || 0;
      if (rem > 0) {
        bgHits++;
        ba.set(bg, rem - 1);
      }
    }
    const bgDice = (2 * bgHits) / (na.length + nb.length - 2);
    return bgDice * 0.65 + charDice * 0.35;
  }

  function unionBboxes(boxes) {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      if (!b) continue;
      if (b[0] < x0) x0 = b[0];
      if (b[1] < y0) y0 = b[1];
      if (b[0] + b[2] > x1) x1 = b[0] + b[2];
      if (b[1] + b[3] > y1) y1 = b[1] + b[3];
    }
    if (!Number.isFinite(x0) || x1 <= x0 || y1 <= y0) return null;
    return [Math.round(x0), Math.round(y0), Math.round(x1 - x0), Math.round(y1 - y0)];
  }

  function clampBbox(b, W, H) {
    const x = Math.max(0, Math.min(W - 4, Math.round(b[0])));
    const y = Math.max(0, Math.min(H - 4, Math.round(b[1])));
    const bw = Math.max(4, Math.min(W - x, Math.round(b[2])));
    const bh = Math.max(4, Math.min(H - y, Math.round(b[3])));
    return [x, y, bw, bh];
  }

  function interpolateMissingBoxes(assigned, mdLines, W, H) {
    const M = assigned.length;
    const anchors = [];
    const heights = [];
    let sumLeft = 0;
    let sumRight = 0;
    for (let i = 0; i < M; i++) {
      if (assigned[i]) {
        anchors.push(i);
        heights.push(assigned[i][3]);
        sumLeft += assigned[i][0];
        sumRight += assigned[i][0] + assigned[i][2];
      }
    }
    if (!anchors.length) return false;

    heights.sort((a, b) => a - b);
    const medH = Math.max(8, heights[heights.length >> 1]);
    const avgLeft = sumLeft / anchors.length;
    const avgRight = sumRight / anchors.length;
    const defaultW = Math.max(24, avgRight - avgLeft);

    // Estimate typical vertical line pitch from consecutive matched anchors
    const steps = [];
    for (let k = 1; k < anchors.length; k++) {
      const i0 = anchors[k - 1];
      const i1 = anchors[k];
      const dy = (assigned[i1][1] - assigned[i0][1]) / (i1 - i0);
      if (dy > medH * 0.6 && dy < medH * 2.8) steps.push(dy);
    }
    steps.sort((a, b) => a - b);
    const medStep = steps.length ? steps[steps.length >> 1] : medH * 1.25;

    // Fill interior gaps smoothly
    for (let k = 0; k < anchors.length - 1; k++) {
      const a = anchors[k];
      const b = anchors[k + 1];
      if (b - a <= 1) continue;
      const ba = assigned[a];
      const bb = assigned[b];
      const count = b - a;
      for (let i = a + 1; i < b; i++) {
        const t = (i - a) / count;
        const y = ba[1] + (bb[1] - ba[1]) * t;
        const h = Math.max(8, Math.min(medH * 1.3, (bb[1] - ba[1]) / count * 0.85 || medH));
        const x = ba[0] + (bb[0] - ba[0]) * t;
        const bw = Math.max(16, ba[2] + (bb[2] - ba[2]) * t);
        assigned[i] = clampBbox([x, y, bw, h], W, H);
      }
    }

    // Extrapolate leading lines before first anchor
    const first = anchors[0];
    if (first > 0) {
      const bf = assigned[first];
      const step = Math.min(medStep, Math.max(medH * 0.9, (bf[1] - H * 0.03) / first));
      for (let i = first - 1; i >= 0; i--) {
        const y = bf[1] - (first - i) * step;
        assigned[i] = clampBbox([avgLeft, y, defaultW, medH], W, H);
      }
    }

    // Extrapolate trailing lines after last anchor
    const last = anchors[anchors.length - 1];
    if (last < M - 1) {
      const bl = assigned[last];
      const rem = M - 1 - last;
      const step = Math.min(medStep, Math.max(medH * 0.9, (H * 0.97 - (bl[1] + bl[3])) / rem));
      for (let i = last + 1; i < M; i++) {
        const y = bl[1] + (i - last) * step;
        assigned[i] = clampBbox([avgLeft, y, defaultW, medH], W, H);
      }
    }

    return true;
  }

  /**
   * Groups reference OCR boxes that sit on the same horizontal visual row (common in tables
   * where an OCR engine emitted separate cell boxes on the same baseline) when the target
   * Markdown page contains table rows.
   */
  function buildReferenceRows(refLines, sx, sy, hasTableRows) {
    const scaled = [];
    for (let i = 0; i < refLines.length; i++) {
      const ln = refLines[i];
      if (!ln || !ln.bbox || ln.bbox.length < 4) continue;
      scaled.push({
        text: String(ln.text || ''),
        bbox: [
          ln.bbox[0] * sx,
          ln.bbox[1] * sy,
          ln.bbox[2] * sx,
          ln.bbox[3] * sy,
        ],
      });
    }
    if (!hasTableRows || scaled.length < 2) return scaled;

    // Merge adjacent reference boxes whose vertical overlap is >60% and that sit side-by-side
    const grouped = [];
    for (let i = 0; i < scaled.length; i++) {
      const cur = scaled[i];
      if (grouped.length > 0) {
        const prev = grouped[grouped.length - 1];
        const pb = prev.bbox;
        const cb = cur.bbox;
        const ovTop = Math.max(pb[1], cb[1]);
        const ovBot = Math.min(pb[1] + pb[3], cb[1] + cb[3]);
        const minH = Math.max(1, Math.min(pb[3], cb[3]));
        const sameRow = ovBot - ovTop > minH * 0.58;
        const sideBySide = cb[0] >= pb[0] + pb[2] * 0.5 || pb[0] >= cb[0] + cb[2] * 0.5;
        if (sameRow && sideBySide) {
          prev.text = `${prev.text} ${cur.text}`.trim();
          prev.bbox = unionBboxes([pb, cb]);
          continue;
        }
      }
      grouped.push({ text: cur.text, bbox: cur.bbox.slice() });
    }
    return grouped;
  }

  /**
   * Tier 1: Monotonic DP alignment of Markdown lines against reference built-in OCR boxes.
   */
  function alignToReferenceOcrBoxes(mdLines, refOcrPage, W, H) {
    if (!refOcrPage || !(refOcrPage.width > 0) || !(refOcrPage.height > 0)) return null;
    const rawRefLines = Array.isArray(refOcrPage.lines) ? refOcrPage.lines : [];
    const sx = W / refOcrPage.width;
    const sy = H / refOcrPage.height;
    const hasTables = mdLines.some((l) => l.isTableRow);
    const refLines = buildReferenceRows(rawRefLines, sx, sy, hasTables);
    const M = mdLines.length;
    const N = refLines.length;
    if (!M || !N) return null;

    // Precompute similarity matrix
    const sim = new Float32Array(M * N);
    for (let i = 0; i < M; i++) {
      for (let j = 0; j < N; j++) {
        sim[i * N + j] = lineSimilarity(mdLines[i].text, refLines[j].text);
      }
    }

    const stride = N + 1;
    const dp = new Float32Array((M + 1) * stride);
    const back = new Uint8Array((M + 1) * stride);
    // Backtrack codes: 1=1:1, 2=skipMd, 3=skipRef, 4=1:2 merge (1 md -> 2 ref), 5=2:1 split (2 md -> 1 ref)
    dp.fill(-1e9);
    dp[0] = 0;
    const SKIP_MD = -0.18;
    const SKIP_REF = -0.07;

    for (let i = 0; i <= M; i++) {
      for (let j = 0; j <= N; j++) {
        const idx = i * stride + j;
        let best = dp[idx];
        let move = back[idx];

        if (i > 0) {
          const cand = dp[(i - 1) * stride + j] + SKIP_MD;
          if (cand > best) {
            best = cand;
            move = 2;
          }
        }
        if (j > 0) {
          const cand = dp[i * stride + (j - 1)] + SKIP_REF;
          if (cand > best) {
            best = cand;
            move = 3;
          }
        }
        if (i > 0 && j > 0) {
          const s11 = sim[(i - 1) * N + (j - 1)];
          const posPen = Math.abs((i - 0.5) / M - (j - 0.5) / N) * 0.22;
          const cand = dp[(i - 1) * stride + (j - 1)] + s11 * 1.45 - posPen;
          if (cand > best) {
            best = cand;
            move = 1;
          }
        }
        if (i > 0 && j > 1) {
          const mergedText = `${refLines[j - 2].text} ${refLines[j - 1].text}`;
          const s12 = lineSimilarity(mdLines[i - 1].text, mergedText);
          const posPen = Math.abs((i - 0.5) / M - (j - 1) / N) * 0.22;
          const cand = dp[(i - 1) * stride + (j - 2)] + s12 * 1.42 - posPen - 0.04;
          if (cand > best) {
            best = cand;
            move = 4;
          }
        }
        if (i > 1 && j > 0) {
          const mergedMd = `${mdLines[i - 2].text} ${mdLines[i - 1].text}`;
          const s21 = lineSimilarity(mergedMd, refLines[j - 1].text);
          const posPen = Math.abs((i - 1) / M - (j - 0.5) / N) * 0.22;
          const cand = dp[(i - 2) * stride + (j - 1)] + s21 * 1.42 - posPen - 0.04;
          if (cand > best) {
            best = cand;
            move = 5;
          }
        }

        dp[idx] = best;
        back[idx] = move;
      }
    }

    const assigned = new Array(M).fill(null);
    let matchedCount = 0;
    let totalSim = 0;
    const minAcceptSim = M === N ? 0.08 : 0.18;

    let ci = M;
    let cj = N;
    while (ci > 0 || cj > 0) {
      const mv = back[ci * stride + cj];
      if (mv === 1 && ci > 0 && cj > 0) {
        const s = sim[(ci - 1) * N + (cj - 1)];
        if (s >= minAcceptSim) {
          assigned[ci - 1] = clampBbox(refLines[cj - 1].bbox, W, H);
          matchedCount += 1;
          totalSim += s;
        }
        ci -= 1;
        cj -= 1;
      } else if (mv === 4 && ci > 0 && cj > 1) {
        const mergedText = `${refLines[cj - 2].text} ${refLines[cj - 1].text}`;
        const s = lineSimilarity(mdLines[ci - 1].text, mergedText);
        if (s >= minAcceptSim) {
          assigned[ci - 1] = clampBbox(unionBboxes([refLines[cj - 2].bbox, refLines[cj - 1].bbox]), W, H);
          matchedCount += 1;
          totalSim += s;
        }
        ci -= 1;
        cj -= 2;
      } else if (mv === 5 && ci > 1 && cj > 0) {
        const mergedMd = `${mdLines[ci - 2].text} ${mdLines[ci - 1].text}`;
        const s = lineSimilarity(mergedMd, refLines[cj - 1].text);
        if (s >= minAcceptSim) {
          const b = refLines[cj - 1].bbox;
          const halfH = Math.max(4, Math.round(b[3] / 2));
          assigned[ci - 2] = clampBbox([b[0], b[1], b[2], halfH], W, H);
          assigned[ci - 1] = clampBbox([b[0], b[1] + halfH, b[2], Math.max(4, b[3] - halfH)], W, H);
          matchedCount += 2;
          totalSim += s * 2;
        }
        ci -= 2;
        cj -= 1;
      } else if (mv === 2 && ci > 0) {
        ci -= 1;
      } else if (mv === 3 && cj > 0) {
        cj -= 1;
      } else if (ci > 0) {
        ci -= 1;
      } else {
        cj -= 1;
      }
    }

    const matchRatio = matchedCount / M;
    const avgSim = matchedCount > 0 ? totalSim / matchedCount : 0;
    if (
      matchedCount === 0 ||
      (M >= 4 && (matchRatio < 0.25 || matchedCount < 2)) ||
      (M >= 4 && matchRatio < 0.45 && avgSim < 0.35)
    ) {
      return null;
    }

    interpolateMissingBoxes(assigned, mdLines, W, H);
    return {
      boxes: assigned,
      matchedCount,
      totalLines: M,
      avgSim: Number(avgSim.toFixed(3)),
    };
  }

  /**
   * Tier 2: Monotonic structural DP alignment of Markdown lines onto visually detected
   * scan ink bands (`[x, y, w, h]`).
   */
  function alignToScanInkBands(mdPage, scanBands, W, H) {
    if (!scanBands || !(scanBands.width > 0) || !(scanBands.height > 0)) return null;
    const mdLines = mdPage.lines || [];
    const M = mdLines.length;
    if (!M) return null;

    const hasTables = mdLines.some((l) => l.isTableRow);
    let chosen = scanBands.single || [];
    let layout = 'single';
    if (
      !hasTables &&
      Array.isArray(scanBands.twoCol) &&
      scanBands.twoCol.length > chosen.length &&
      Math.abs(scanBands.twoCol.length - M) + 2 < Math.abs(chosen.length - M)
    ) {
      chosen = scanBands.twoCol;
      layout = 'two-column';
    }
    const K = chosen.length;
    if (K === 0 || (M >= 4 && K < 2)) return null;

    const sx = W / scanBands.width;
    const sy = H / scanBands.height;
    const bands = chosen.map((b) => clampBbox([b[0] * sx, b[1] * sy, b[2] * sx, b[3] * sy], W, H));

    // Guard against severe under-segmentation (e.g. a noisy/ornamental scan where far fewer
    // bands were separated than text lines): distribute lines inside the detected ink block
    // rather than mapping lines onto oversized multi-line blobs.
    if (M >= 6 && K < M * 0.48) {
      const lefts = bands.map((b) => b[0]).sort((a, c) => a - c);
      const rights = bands.map((b) => b[0] + b[2]).sort((a, c) => a - c);
      const blockX0 = lefts[Math.floor(lefts.length * 0.15)];
      const blockX1 = rights[Math.min(rights.length - 1, Math.floor(rights.length * 0.85))];
      const blockY0 = Math.min(...bands.map((b) => b[1]));
      const blockY1 = Math.max(...bands.map((b) => b[1] + b[3]));
      if (blockX1 - blockX0 >= W * 0.25 && blockY1 - blockY0 >= H * 0.2) {
        const boxes = alignProportionalInRect(mdPage, W, H, blockX0, blockY0, blockX1, blockY1);
        return {
          boxes,
          matchedCount: M,
          bandCount: K,
          totalLines: M,
          layout: 'block-fit',
        };
      }
      return null;
    }

    // Mark paragraph/region breaks on mdLines so DP rewards aligning them with larger Y gaps
    const isParaStart = new Uint8Array(M);
    let idxCursor = 0;
    for (let r = 0; r < mdPage.regions.length; r++) {
      if (r > 0 && idxCursor < M) isParaStart[idxCursor] = 1;
      idxCursor += mdPage.regions[r].lines.length;
    }

    // Relative character-length expectations vs band widths
    const lens = mdLines.map((l) => Math.max(1, String(l.text || '').replace(/\s+/g, ' ').trim().length));
    const maxLen = Math.max(1, ...lens);
    const maxBandW = Math.max(1, ...bands.map((b) => b[2]));

    // Median band height and gap to identify visual paragraph breaks
    const bandHs = bands.map((b) => b[3]).sort((a, c) => a - c);
    const medBandH = Math.max(8, bandHs[bandHs.length >> 1]);
    const gaps = [];
    for (let j = 1; j < K; j++) {
      const g = bands[j][1] - (bands[j - 1][1] + bands[j - 1][3]);
      if (g > 0 && g < H * 0.25) gaps.push(g);
    }
    gaps.sort((a, b) => a - b);
    const medGap = gaps.length ? gaps[gaps.length >> 1] : Math.max(4, H * 0.008);

    const stride = K + 1;
    const dp = new Float32Array((M + 1) * stride);
    const back = new Uint8Array((M + 1) * stride);
    dp.fill(-1e9);
    dp[0] = 0;

    // Slight penalties when dropping a line or band; reward close relative position + width + paragraph break
    const SKIP_MD = -0.35;
    const SKIP_BAND = -0.18;

    for (let i = 0; i <= M; i++) {
      for (let j = 0; j <= K; j++) {
        const cur = i * stride + j;
        let best = dp[cur];
        let move = back[cur];

        if (i > 0) {
          const cand = dp[(i - 1) * stride + j] + SKIP_MD;
          if (cand > best) {
            best = cand;
            move = 2;
          }
        }
        if (j > 0) {
          const cand = dp[i * stride + (j - 1)] + SKIP_BAND;
          if (cand > best) {
            best = cand;
            move = 3;
          }
        }
        if (i > 0 && j > 0) {
          const normLen = Math.min(1, lens[i - 1] / maxLen);
          const normW = Math.min(1, bands[j - 1][2] / maxBandW);
          const widthScore = 1 - Math.abs(normLen - normW);
          const posScore = 1 - Math.min(1, Math.abs((i - 0.5) / M - (j - 0.5) / K) * 2.2);
          let gapBonus = 0;
          if (i > 1 && j > 1 && isParaStart[i - 1]) {
            const g = bands[j - 1][1] - (bands[j - 2][1] + bands[j - 2][3]);
            if (g > medGap * 1.45 || g < 0) gapBonus = 0.25;
          }
          const cand = dp[(i - 1) * stride + (j - 1)] + 0.65 * posScore + 0.35 * widthScore + gapBonus;
          if (cand > best) {
            best = cand;
            move = 1;
          }
        }
        if (i > 1 && j > 0 && M > K && bands[j - 1][3] >= medBandH * 1.35) {
          // 2 md lines sharing 1 tall merged band
          const posScore = 1 - Math.min(1, Math.abs((i - 1) / M - (j - 0.5) / K) * 2.2);
          const cand = dp[(i - 2) * stride + (j - 1)] + 0.6 * posScore - 0.08;
          if (cand > best) {
            best = cand;
            move = 5;
          }
        }
        dp[cur] = best;
        back[cur] = move;
      }
    }

    const assigned = new Array(M).fill(null);
    let matchedCount = 0;
    let ci = M;
    let cj = K;
    while (ci > 0 || cj > 0) {
      const mv = back[ci * stride + cj];
      if (mv === 1 && ci > 0 && cj > 0) {
        assigned[ci - 1] = bands[cj - 1];
        matchedCount += 1;
        ci -= 1;
        cj -= 1;
      } else if (mv === 5 && ci > 1 && cj > 0) {
        const b = bands[cj - 1];
        const halfH = Math.max(4, Math.round(b[3] / 2));
        assigned[ci - 2] = clampBbox([b[0], b[1], b[2], halfH], W, H);
        assigned[ci - 1] = clampBbox([b[0], b[1] + halfH, b[2], Math.max(4, b[3] - halfH)], W, H);
        matchedCount += 2;
        ci -= 2;
        cj -= 1;
      } else if (mv === 2 && ci > 0) {
        ci -= 1;
      } else if (mv === 3 && cj > 0) {
        cj -= 1;
      } else if (ci > 0) {
        ci -= 1;
      } else {
        cj -= 1;
      }
    }

    if (matchedCount === 0) return null;
    interpolateMissingBoxes(assigned, mdLines, W, H);
    return {
      boxes: assigned,
      matchedCount,
      bandCount: K,
      totalLines: M,
      layout,
    };
  }

  function alignProportionalInRect(mdPage, W, H, leftX, topY, rightX, botY) {
    const mdLines = mdPage.lines || [];
    const M = mdLines.length;
    if (!M) return [];
    const maxLineW = Math.max(24, rightX - leftX);
    const items = [];
    let totalWeight = 0;
    for (let r = 0; r < mdPage.regions.length; r++) {
      const reg = mdPage.regions[r];
      if (r > 0) totalWeight += 0.55;
      const lineWeight = reg.type === 'heading' ? 1.35 : reg.type === 'table' ? 0.95 : 1.0;
      for (let l = 0; l < reg.lines.length; l++) {
        items.push({
          regionGapBefore: r > 0 && l === 0 ? 0.55 : 0,
          weight: lineWeight,
          line: reg.lines[l],
        });
        totalWeight += lineWeight;
      }
    }
    const availH = Math.max(40, botY - topY);
    const maxUnitH = H * 0.042;
    const unitH = Math.min(maxUnitH, availH / Math.max(1, totalWeight));
    const maxLen = Math.max(
      12,
      ...mdLines.map((l) => String(l.text || '').replace(/\s+/g, ' ').trim().length)
    );
    const boxes = [];
    let curY = topY;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      curY += it.regionGapBefore * unitH;
      const bh = Math.max(8, it.weight * unitH * 0.8);
      const textLen = Math.max(1, String(it.line.text || '').replace(/\s+/g, ' ').trim().length);
      const widthRatio = it.line.isTableRow
        ? 0.98
        : Math.max(0.18, Math.min(1, textLen / maxLen));
      const bw = Math.max(24, maxLineW * widthRatio);
      boxes.push(clampBbox([leftX, curY, bw, bh], W, H));
      curY += it.weight * unitH;
    }
    return boxes;
  }

  /**
   * Tier 3: Layout-weighted proportional alignment across the printable page area.
   * Respects non-text exclusion zones (like cover diagrams) when inferred OCR page bounds
   * are known, and caps line heights to realistic book typography so sparse pages look crisp.
   */
  function alignProportional(mdPage, W, H, bookDims) {
    const mdLines = mdPage.lines || [];
    if (!mdLines.length) return [];

    let topY = H * 0.07;
    let botY = H * 0.93;
    const leftX = W * 0.08;
    const rightX = W * 0.92;

    // Exclude huge bottom/top cover diagrams when we know the source bbox coordinate space
    const nts = mdPage.nonTextRegions || [];
    if (nts.length && bookDims && bookDims.width > 0 && bookDims.height > 0) {
      for (let i = 0; i < nts.length; i++) {
        const r = nts[i];
        const wFrac = (r.x1 - r.x0) / bookDims.width;
        const y0Frac = r.y0 / bookDims.height;
        const y1Frac = r.y1 / bookDims.height;
        const hFrac = y1Frac - y0Frac;
        if (wFrac > 0.45 && hFrac > 0.3 && hFrac < 0.82) {
          if (y0Frac > 0.25 && y1Frac > 0.72) {
            botY = Math.min(botY, Math.max(topY + H * 0.15, y0Frac * H - H * 0.02));
          } else if (y0Frac < 0.22 && y1Frac < 0.72) {
            topY = Math.max(topY, Math.min(botY - H * 0.15, y1Frac * H + H * 0.02));
          }
        }
      }
    }

    return alignProportionalInRect(mdPage, W, H, leftX, topY, rightX, botY);
  }

  /**
   * Aligns a parsed Markdown page onto the scan coordinate system using the best available tier.
   * Returns a normalized Archive Annotator OCR page object ready for `renderOcrPage`.
   */
  function alignMarkdownPageToScan(mdPage, ctx) {
    const c = ctx || {};
    const W =
      Math.round(Number(c.scanWidth) || 0) ||
      Math.round(Number(c.refOcrPage && c.refOcrPage.width) || 0) ||
      Math.round(Number(c.scanBands && c.scanBands.width) || 0) ||
      1000;
    const H =
      Math.round(Number(c.scanHeight) || 0) ||
      Math.round(Number(c.refOcrPage && c.refOcrPage.height) || 0) ||
      Math.round(Number(c.scanBands && c.scanBands.height) || 0) ||
      1414;

    if (!mdPage || !mdPage.lines || !mdPage.lines.length) {
      return {
        width: W,
        height: H,
        regions: [],
        lines: [],
        sourceCounts: {},
        uncertainCount: 0,
        unplaced: 0,
        alignMode: 'empty',
        alignStats: null,
        nonTextRegions: (mdPage && mdPage.nonTextRegions) || [],
      };
    }

    let boxes = null;
    let alignMode = 'proportional';
    let alignStats = null;

    // Tier 1: Built-in reference OCR bounding boxes
    const tier1 = alignToReferenceOcrBoxes(mdPage.lines, c.refOcrPage, W, H);
    if (tier1) {
      boxes = tier1.boxes;
      alignMode = 'ocr-boxes';
      alignStats = {
        matched: tier1.matchedCount,
        total: tier1.totalLines,
        avgSim: tier1.avgSim,
      };
    }

    // Tier 2: Visual scan ink-band detection
    if (!boxes) {
      const tier2 = alignToScanInkBands(mdPage, c.scanBands, W, H);
      if (tier2) {
        boxes = tier2.boxes;
        alignMode = 'scan-lines';
        alignStats = {
          matched: tier2.matchedCount,
          bands: tier2.bandCount,
          total: tier2.totalLines,
          layout: tier2.layout,
        };
      }
    }

    // Tier 3: Proportional layout fallback
    if (!boxes) {
      boxes = alignProportional(mdPage, W, H, c.bookDims);
      alignMode = 'proportional';
      alignStats = { total: mdPage.lines.length };
    }

    // Clone regions & lines with assigned bboxes (keep parsedMd immutable across re-alignments)
    const outRegions = [];
    const outLines = [];
    let flatIdx = 0;
    const srcKey = (c.sourceKey && String(c.sourceKey)) || 'custom-md';

    for (let r = 0; r < mdPage.regions.length; r++) {
      const srcReg = mdPage.regions[r];
      const regLines = [];
      for (let l = 0; l < srcReg.lines.length; l++) {
        const srcLn = srcReg.lines[l];
        const ln = {
          id: srcLn.id,
          text: srcLn.text,
          bbox: boxes[flatIdx] || null,
          src: srcKey,
          uncertain: false,
        };
        if (srcLn.cells) {
          ln.cells = srcLn.cells;
          ln.maxCols = srcLn.maxCols;
          ln.isTableRow = true;
        }
        regLines.push(ln);
        outLines.push(ln);
        flatIdx += 1;
      }
      const regOut = {
        type: srcReg.type,
        handwritten: false,
        lines: regLines,
      };
      if (srcReg.maxCols) regOut.maxCols = srcReg.maxCols;
      outRegions.push(regOut);
    }

    return {
      width: W,
      height: H,
      regions: outRegions,
      lines: outLines,
      sourceCounts: outLines.length ? { [srcKey]: outLines.length } : {},
      uncertainCount: 0,
      unplaced: 0,
      alignMode,
      alignStats,
      nonTextRegions: mdPage.nonTextRegions || [],
    };
  }

  function makeSearchablePage(canvas, rawLines) {
    const cleanLines = (Array.isArray(rawLines) ? rawLines : [])
      .map((s) => String(s || '').replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    const text = cleanLines.join(' ');
    return {
      pageId: `p${String(canvas).padStart(3, '0')}`,
      canvas: Number(canvas),
      text,
      lower: text.toLowerCase(),
      lines: cleanLines.map((t) => ({ text: t, breakNo: false })),
    };
  }

  /**
   * Builds an Archive Annotator `OcrProvider` backed by a parsed Markdown OCR file.
   * Supports runtime page-offset adjustments, multi-book switching, single-page pinning,
   * and cache invalidation when scan pixels or built-in reference boxes finish loading.
   */
  function createMarkdownOcrProvider(parsedMd, opts) {
    const cfg = opts || {};
    const books = (parsedMd && parsedMd.books) || [];
    let activeBookIdx =
      Number.isInteger(cfg.bookIdx) && cfg.bookIdx >= 0 && cfg.bookIdx < books.length
        ? cfg.bookIdx
        : (parsedMd && parsedMd.defaultBookIdx) || 0;
    let pageOffset = Number.isFinite(Number(cfg.pageOffset)) ? Math.round(Number(cfg.pageOffset)) : 0;
    let singlePageCanvas = Math.max(1, Math.round(Number(cfg.singlePageCanvas) || 1));

    const kind = cfg.kind === 'url' ? 'url' : 'file';
    const fileName = String(cfg.fileName || '').trim();
    const url = String(cfg.url || '').trim();
    const alignedPageCache = new Map();

    const activeBook = () => books[activeBookIdx] || books[0] || null;

    const computeSourceLabel = () => {
      const b = activeBook();
      const run = b && b.sourceRun ? b.sourceRun : '';
      const name = fileName || (b && b.title) || 'Custom Markdown';
      if (run && name && !name.includes(run)) return `${run} (${name})`;
      return run || name;
    };

    const resolveMdPageForCanvas = (canvas) => {
      const b = activeBook();
      if (!b) return null;
      if (b.isSinglePage) {
        return Number(canvas) === singlePageCanvas ? b.pages.get(1) || null : null;
      }
      const mdNum = Number(canvas) - pageOffset;
      return b.pages.get(mdNum) || null;
    };

    const getNormalizedExcludeRects = (mdPage) => {
      const b = activeBook();
      if (!mdPage || !mdPage.nonTextRegions || !mdPage.nonTextRegions.length) return [];
      if (!b || !(b.inferredWidth > 0) || !(b.inferredHeight > 0)) return [];
      const out = [];
      for (let i = 0; i < mdPage.nonTextRegions.length; i++) {
        const r = mdPage.nonTextRegions[i];
        out.push([
          Math.max(0, Math.min(1, r.x0 / b.inferredWidth)),
          Math.max(0, Math.min(1, r.y0 / b.inferredHeight)),
          Math.max(0, Math.min(1, r.x1 / b.inferredWidth)),
          Math.max(0, Math.min(1, r.y1 / b.inferredHeight)),
        ]);
      }
      return out;
    };

    const provider = {
      id: `custom-md:${kind}:${url || fileName || Date.now()}`,
      get sourceLabel() {
        return computeSourceLabel();
      },
      get shortLabel() {
        const b = activeBook();
        return (b && b.sourceRun) || fileName || (b && b.title) || 'Custom .md';
      },
      trustTier: 'custom',
      defaultExpanded: true,
      supportsExactSeq: true,
      isCustomMarkdown: true,
      kind,
      fileName,
      url,
      books,
      getActiveBook: activeBook,
      getActiveBookIdx: () => activeBookIdx,
      getPageOffset: () => pageOffset,
      getSinglePageCanvas: () => singlePageCanvas,
      isSinglePage: () => Boolean(activeBook() && activeBook().isSinglePage),
      setActiveBookIdx(idx) {
        if (idx >= 0 && idx < books.length && idx !== activeBookIdx) {
          activeBookIdx = idx;
          alignedPageCache.clear();
        }
      },
      setPageOffset(nextOff) {
        const v = Number.isFinite(Number(nextOff)) ? Math.round(Number(nextOff)) : 0;
        if (v !== pageOffset) {
          pageOffset = v;
          alignedPageCache.clear();
        }
      },
      setSinglePageCanvas(canvas) {
        const v = Math.max(1, Math.round(Number(canvas) || 1));
        if (v !== singlePageCanvas) {
          singlePageCanvas = v;
          alignedPageCache.clear();
        }
      },
      invalidateAlignment(canvas) {
        if (canvas) {
          alignedPageCache.delete(Number(canvas));
        } else {
          alignedPageCache.clear();
        }
      },
      getCachedAlignMode(canvas) {
        const rec = alignedPageCache.get(Number(canvas));
        return rec ? rec.alignMode : '';
      },
      async loadBook() {
        const b = activeBook();
        const pagesByCanvas = new Map();
        const textCanvases = [];
        const textCanvasSet = new Set();

        if (b) {
          if (b.isSinglePage) {
            const pg = b.pages.get(1);
            const lineCount = pg ? pg.lines.length : 0;
            pagesByCanvas.set(singlePageCanvas, {
              id: (pg && pg.pageTag) || `p${String(singlePageCanvas).padStart(3, '0')}`,
              lines: lineCount,
            });
            if (lineCount > 0) {
              textCanvases.push(singlePageCanvas);
              textCanvasSet.add(singlePageCanvas);
            }
          } else {
            for (let i = 0; i < b.pageNumbers.length; i++) {
              const mdNum = b.pageNumbers[i];
              const canvas = mdNum + pageOffset;
              if (canvas < 1) continue;
              const pg = b.pages.get(mdNum);
              const lineCount = pg ? pg.lines.length : 0;
              pagesByCanvas.set(canvas, {
                id: (pg && pg.pageTag) || `p${String(canvas).padStart(3, '0')}`,
                lines: lineCount,
              });
              if (lineCount > 0) {
                textCanvases.push(canvas);
                textCanvasSet.add(canvas);
              }
            }
            textCanvases.sort((a, c) => a - c);
          }
        }

        return {
          pagesByCanvas,
          textCanvases,
          textCanvasSet,
          sourceLabel: computeSourceLabel(),
          trustTier: 'custom',
        };
      },
      async loadPage(canvas) {
        const num = Number(canvas);
        const mdPage = resolveMdPageForCanvas(num);
        const b = activeBook();
        if (!mdPage || !mdPage.lines.length) {
          return {
            width: 0,
            height: 0,
            regions: [],
            lines: [],
            sourceCounts: {},
            uncertainCount: 0,
            unplaced: 0,
            alignMode: 'empty',
            alignStats: null,
          };
        }

        const cached = alignedPageCache.get(num);
        if (cached && cached.alignMode === 'ocr-boxes') {
          return cached;
        }

        const excludeRects = getNormalizedExcludeRects(mdPage);
        let refOcrPage = null;
        if (typeof cfg.getReferenceOcrPage === 'function') {
          try {
            refOcrPage = await cfg.getReferenceOcrPage(num);
          } catch (_) {
            refOcrPage = null;
          }
        }

        const hasRefBoxes = Boolean(
          refOcrPage &&
            refOcrPage.width > 0 &&
            refOcrPage.height > 0 &&
            Array.isArray(refOcrPage.lines) &&
            refOcrPage.lines.some((l) => l && l.bbox)
        );

        let scanInfo = null;
        if (typeof cfg.getScanInfo === 'function') {
          try {
            // Only extract pixel ink bands when Tier 1 reference OCR boxes aren't available
            scanInfo = await cfg.getScanInfo(num, {
              needBands: !hasRefBoxes,
              excludeRects,
            });
          } catch (_) {
            scanInfo = null;
          }
        }

        let aligned = alignMarkdownPageToScan(mdPage, {
          refOcrPage: hasRefBoxes ? refOcrPage : null,
          scanBands: scanInfo && scanInfo.scanBands ? scanInfo.scanBands : null,
          scanWidth: scanInfo && scanInfo.scanWidth ? scanInfo.scanWidth : 0,
          scanHeight: scanInfo && scanInfo.scanHeight ? scanInfo.scanHeight : 0,
          bookDims: b ? { width: b.inferredWidth, height: b.inferredHeight } : null,
          sourceKey: 'custom-md',
        });

        // If Tier 1 ref boxes were rejected (e.g. garbled wrong-language reference OCR) and
        // we skipped band detection initially, try Tier 2 pixel ink bands now.
        if (
          hasRefBoxes &&
          aligned.alignMode === 'proportional' &&
          typeof cfg.getScanInfo === 'function'
        ) {
          try {
            const bandInfo = await cfg.getScanInfo(num, { needBands: true, excludeRects });
            if (bandInfo && bandInfo.scanBands) {
              aligned = alignMarkdownPageToScan(mdPage, {
                refOcrPage: null,
                scanBands: bandInfo.scanBands,
                scanWidth: bandInfo.scanWidth || (scanInfo && scanInfo.scanWidth) || 0,
                scanHeight: bandInfo.scanHeight || (scanInfo && scanInfo.scanHeight) || 0,
                bookDims: b ? { width: b.inferredWidth, height: b.inferredHeight } : null,
                sourceKey: 'custom-md',
              });
            }
          } catch (_) {}
        }

        alignedPageCache.set(num, aligned);
        return aligned;
      },
      async loadFullText() {
        const b = activeBook();
        if (!b) return [];
        const out = [];
        if (b.isSinglePage) {
          const pg = b.pages.get(1);
          if (pg && pg.lines.length) {
            out.push(makeSearchablePage(singlePageCanvas, pg.lines.map((l) => l.text)));
          }
          return out;
        }
        for (let i = 0; i < b.pageNumbers.length; i++) {
          const mdNum = b.pageNumbers[i];
          const canvas = mdNum + pageOffset;
          if (canvas < 1) continue;
          const pg = b.pages.get(mdNum);
          if (pg && pg.lines.length) {
            out.push(makeSearchablePage(canvas, pg.lines.map((l) => l.text)));
          }
        }
        out.sort((a, c) => a.canvas - c.canvas);
        return out;
      },
    };

    return provider;
  }

  return {
    normalizeMarkdownUrl,
    cleanLatexExpr,
    cleanInlineMarkdown,
    parseHtmlTableBlock,
    parsePageMarkdownBody,
    parseMarkdownOcr,
    pickMatchingBookIndex,
    detectScanTextBandsFromGray,
    lineSimilarity,
    alignToReferenceOcrBoxes,
    alignToScanInkBands,
    alignProportional,
    alignMarkdownPageToScan,
    createMarkdownOcrProvider,
  };
});
