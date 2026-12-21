/* ========================================================================
 * MARKDOWN VISUAL DIFF ENGINE (Safe Parser + Semantic Block & Table Diff)
 * ======================================================================== */

import { DiffEngine } from './diffEngine.js';

const ALERT_TYPES = {
  note: { label: 'Nota', icon: 'ℹ️' },
  tip: { label: 'Consejo', icon: '💡' },
  important: { label: 'Importante', icon: '📌' },
  warning: { label: 'Aviso', icon: '⚠️' },
  caution: { label: 'Precaución', icon: '🛑' }
};

function renderAlertBlock(alertKind, bodyHtml, extraClass) {
  const info = ALERT_TYPES[alertKind] || ALERT_TYPES.note;
  const cls = `md-alert md-alert-${alertKind}${extraClass ? ` ${extraClass}` : ''}`;
  return `<div class="${cls}"><div class="md-alert-title">${info.icon} ${info.label}</div><div class="md-alert-body">${bodyHtml}</div></div>`;
}

function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeUrl(url) {
  const cleaned = String(url == null ? '' : url).replace(/[\u0000-\u001f\u007f]+/g, '').trim();
  if (!cleaned) return '#';
  if (/^(https?:|mailto:)/i.test(cleaned)) {
    return escapeHtml(cleaned);
  }
  if (/^\\/.test(cleaned) || /^\/\//.test(cleaned)) {
    return '#';
  }
  if (/^(#|\/|\.\.?\/)/.test(cleaned)) {
    return escapeHtml(cleaned);
  }
  const schemePart = cleaned.split(/[/?#]/)[0];
  if (schemePart.indexOf(':') === -1) {
    return escapeHtml(cleaned);
  }
  return '#';
}

function unescapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function resolveRelativeAssetPath(docPath, rawSrc) {
  let clean = String(rawSrc || '').trim().split('#')[0].split('?')[0].replace(/\\/g, '/');
  try { clean = decodeURIComponent(clean); } catch {}
  if (!clean) return '';
  if (clean.charAt(0) === '/') {
    return clean.replace(/^\/+/, '');
  }
  let docDir = '';
  const dNorm = String(docPath || '').replace(/\\/g, '/');
  const lastSlash = dNorm.lastIndexOf('/');
  if (lastSlash !== -1) docDir = dNorm.slice(0, lastSlash);
  const combined = docDir ? `${docDir}/${clean}` : clean;
  const parts = combined.split('/');
  const stack = [];
  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i];
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (stack.length > 0 && stack[stack.length - 1] !== '..') stack.pop();
      else stack.push('..');
    } else {
      stack.push(seg);
    }
  }
  return stack.join('/');
}

function resolveImageSrc(rawSrc, renderCtx) {
  const trimmed = String(rawSrc == null ? '' : rawSrc).replace(/[\u0000-\u001f\u007f]+/g, '').trim();
  if (!trimmed) return { found: false, src: null, resolvedPath: '', isExternal: false };
  const lower = trimmed.toLowerCase();
  if (lower.indexOf('javascript:') === 0 || lower.indexOf('vbscript:') === 0) {
    return { found: false, src: null, resolvedPath: '', isExternal: false };
  }
  if (/^data:image\/(png|jpeg|jpg|gif|webp|bmp|svg\+xml|x-icon);/i.test(trimmed)) {
    return { found: true, src: trimmed, resolvedPath: '', isExternal: false };
  }
  if (lower.indexOf('data:') === 0) {
    return { found: false, src: null, resolvedPath: '', isExternal: false };
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return { found: true, src: trimmed, resolvedPath: trimmed, isExternal: true };
  }

  const ctx = renderCtx || {};
  const resolved = resolveRelativeAssetPath(ctx.docPath || '', trimmed);
  const noParent = resolved.replace(/^(\.\.\/)+/, '');
  const beforeA = ctx.beforeAssets || {};
  const afterA = ctx.afterAssets || {};
  const sharedA = ctx.sharedAssets || {};

  const candidates = ctx.side === 'before'
    ? [beforeA[resolved], beforeA[noParent], sharedA[resolved], sharedA[noParent], afterA[resolved], afterA[noParent]]
    : [afterA[resolved], afterA[noParent], sharedA[resolved], sharedA[noParent], beforeA[resolved], beforeA[noParent]];

  for (let c = 0; c < candidates.length; c++) {
    if (candidates[c]) {
      return { found: true, src: candidates[c], resolvedPath: resolved, isExternal: false };
    }
  }
  return { found: false, src: null, resolvedPath: resolved || trimmed, isExternal: false };
}

function buildImageTagHtml(rawUrl, rawAlt, rawTitle, rawWidth, rawHeight, renderCtx) {
  const resolved = resolveImageSrc(rawUrl, renderCtx);
  if (!resolved.found) {
    const label = resolved.resolvedPath || rawUrl;
    return `<span class="md-img-missing" title="Imagen no disponible en los archivos cargados">🖼️ Imagen no encontrada: <code>${escapeHtml(label)}</code></span>`;
  }
  let attrs = `class="md-inline-img" src="${escapeHtml(resolved.src)}" alt="${escapeHtml(rawAlt || '')}" loading="lazy"`;
  if (rawTitle) attrs += ` title="${escapeHtml(rawTitle)}"`;
  if (resolved.resolvedPath) attrs += ` data-img-path="${escapeHtml(resolved.resolvedPath)}"`;
  if (rawWidth && /^\d{1,4}$/.test(String(rawWidth))) attrs += ` width="${rawWidth}"`;
  if (rawHeight && /^\d{1,4}$/.test(String(rawHeight))) attrs += ` height="${rawHeight}"`;
  return `<span class="md-img-wrap"><img ${attrs}></span>`;
}

function containsImageSyntax(rawText) {
  const s = String(rawText || '');
  return /!\[[^\]]*\]\([^)]+\)/.test(s) || /<img\s+[^>]*src\s*=/i.test(s);
}

function extractImageSrcs(rawText) {
  const s = String(rawText || '');
  const out = [];
  const mdRe = /!\[[^\]]*\]\(([^)]+)\)/g;
  let m;
  while ((m = mdRe.exec(s)) !== null) {
    const inner = m[1].trim();
    const mm = inner.match(/^<([^>]+)>(?:\s+["'].*["'])?$/) || inner.match(/^(\S+)(?:\s+["'].*["'])?$/);
    if (mm && mm[1]) out.push(mm[1]);
  }
  const htmlRe = /<img\s+([^>]+)>/gi;
  while ((m = htmlRe.exec(s)) !== null) {
    const sm = m[1].match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i);
    if (sm) out.push(sm[1] || sm[2] || sm[3] || '');
  }
  return out;
}

function hasChangedImageAsset(rawText, renderCtx) {
  if (!renderCtx || !renderCtx.beforeAssets || !renderCtx.afterAssets) return false;
  const srcs = extractImageSrcs(rawText);
  for (let i = 0; i < srcs.length; i++) {
    const resolved = resolveRelativeAssetPath(renderCtx.docPath || '', srcs[i]);
    if (!resolved) continue;
    const bVal = renderCtx.beforeAssets[resolved];
    const aVal = renderCtx.afterAssets[resolved];
    if ((bVal || aVal) && bVal !== aVal) return true;
  }
  return false;
}

function renderInlineMarkdown(rawText, renderCtx) {
  let escaped = escapeHtml(rawText);
  const codeSlots = [];
  escaped = escaped.replace(/`([^`]+)`/g, (_, code) => {
    const token = `\u0001CODE${codeSlots.length}\u0002`;
    codeSlots.push(`<code>${code}</code>`);
    return token;
  });
  const imgSlots = [];
  escaped = escaped.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_, rawAlt, rawInner) => {
    const inner = unescapeHtml(rawInner).trim();
    const m = inner.match(/^<([^>]+)>(?:\s+(?:"(.*)"|'(.*)'))?$/) ||
      inner.match(/^([^\s]+)(?:\s+(?:"(.*)"|'(.*)'))?$/);
    if (!m) return `![${rawAlt}](${rawInner})`;
    const url = m[1] || '';
    const title = m[2] != null ? m[2] : (m[3] || '');
    const token = `\u0001IMG${imgSlots.length}\u0002`;
    imgSlots.push(buildImageTagHtml(url, unescapeHtml(rawAlt), title, '', '', renderCtx));
    return token;
  });
  escaped = escaped.replace(/&lt;img\s+((?:(?!&gt;).)+?)\/?&gt;/gi, (fullMatch, attrEsc) => {
    const attrRaw = unescapeHtml(attrEsc);
    function getAttr(name) {
      const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i');
      const am = attrRaw.match(re);
      return am ? (am[1] != null ? am[1] : (am[2] != null ? am[2] : (am[3] || ''))) : '';
    }
    const srcVal = getAttr('src');
    if (!srcVal) return fullMatch;
    const token = `\u0001IMG${imgSlots.length}\u0002`;
    imgSlots.push(buildImageTagHtml(srcVal, getAttr('alt'), getAttr('title'), getAttr('width'), getAttr('height'), renderCtx));
    return token;
  });
  const linkSlots = [];
  escaped = escaped.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
    const safeHref = sanitizeUrl(unescapeHtml(url));
    const token = `\u0001LNK${linkSlots.length}\u0002`;
    linkSlots.push(`<a href="${safeHref}" target="_blank" rel="noopener noreferrer">${label}</a>`);
    return token;
  });
  escaped = escaped.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  escaped = escaped.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  escaped = escaped.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>');

  escaped = escaped.replace(/\u0001LNK(\d+)\u0002/g, (_, idx) => linkSlots[Number(idx)] || '');
  escaped = escaped.replace(/\u0001IMG(\d+)\u0002/g, (_, idx) => imgSlots[Number(idx)] || '');
  escaped = escaped.replace(/\u0001CODE(\d+)\u0002/g, (_, idx) => codeSlots[Number(idx)] || '');
  return escaped;
}

function renderInlineWordDiff(oldRaw, newRaw) {
  const wd = DiffEngine.wordDiff(oldRaw, newRaw);
  const a = DiffEngine.tokenizeWords(oldRaw);
  const b = DiffEngine.tokenizeWords(newRaw);
  const edits = DiffEngine._myersRaw(a, b, (x, y) => x === y);
  const out = [];
  let delBuf = '';
  let insBuf = '';

  function flushPending() {
    if (delBuf) {
      out.push(`<del class="md-del">${escapeHtml(delBuf)}</del>`);
      delBuf = '';
    }
    if (insBuf) {
      out.push(`<ins class="md-ins">${escapeHtml(insBuf)}</ins>`);
      insBuf = '';
    }
  }

  for (let i = 0; i < edits.length; i++) {
    const ed = edits[i];
    if (ed.type === 'equal') {
      flushPending();
      out.push(escapeHtml(a[ed.aIndex]));
    } else if (ed.type === 'delete') {
      delBuf += a[ed.aIndex];
    } else {
      insBuf += b[ed.bIndex];
    }
  }
  flushPending();
  return { html: out.join(''), similarity: wd.similarity };
}

function isTableSeparator(line) {
  return /^\s*\|?(\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/.test(line);
}

function parseTableRow(line) {
  let trimmed = line.trim();
  if (trimmed.charAt(0) === '|') trimmed = trimmed.slice(1);
  if (trimmed.charAt(trimmed.length - 1) === '|') trimmed = trimmed.slice(0, -1);
  return trimmed.split('|').map((c) => c.trim());
}

function parseMarkdownBlocks(md) {
  const norm = DiffEngine.normalizeLineEndings(md);
  if (!norm.trim()) return [];
  const lines = norm.split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const startLine = i + 1;

    const fenceMatch = line.match(/^\s*```(.*)$/);
    if (fenceMatch) {
      const lang = fenceMatch[1].trim();
      const codeLines = [];
      i++;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({
        type: 'code',
        lang,
        code: codeLines.join('\n'),
        raw: '```' + lang + '\n' + codeLines.join('\n') + '\n```',
        startLine,
        endLine: i
      });
      continue;
    }

    const headMatch = line.match(/^(#{1,6})\s+(.*)$/);
    if (headMatch) {
      i++;
      blocks.push({
        type: 'heading',
        level: headMatch[1].length,
        text: headMatch[2],
        raw: line,
        startLine,
        endLine: i
      });
      continue;
    }

    if (/^\s*([-*_])\s*\1\s*\1[\s\1]*$/.test(line)) {
      i++;
      blocks.push({ type: 'hr', raw: line, startLine, endLine: i });
      continue;
    }

    if (line.indexOf('|') !== -1 && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const header = parseTableRow(line);
      const rawTableLines = [line, lines[i + 1]];
      i += 2;
      const bodyRows = [];
      while (i < lines.length && lines[i].trim() && lines[i].indexOf('|') !== -1) {
        bodyRows.push(parseTableRow(lines[i]));
        rawTableLines.push(lines[i]);
        i++;
      }
      blocks.push({
        type: 'table',
        header,
        rows: bodyRows,
        raw: rawTableLines.join('\n'),
        startLine,
        endLine: i
      });
      continue;
    }

    if (/^\s*>/.test(line)) {
      const qLines = [];
      const qRaw = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        qRaw.push(lines[i]);
        qLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      const alertMatch = qLines.length > 0
        ? qLines[0].match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i)
        : null;
      if (alertMatch) {
        const alertKind = alertMatch[1].toLowerCase();
        const rest = [];
        if (alertMatch[2]) rest.push(alertMatch[2]);
        for (let ai = 1; ai < qLines.length; ai++) rest.push(qLines[ai]);
        blocks.push({
          type: 'alert',
          alertKind,
          text: rest.join(' ').trim(),
          raw: qRaw.join('\n'),
          startLine,
          endLine: i
        });
      } else {
        blocks.push({
          type: 'blockquote',
          text: qLines.join(' '),
          raw: qRaw.join('\n'),
          startLine,
          endLine: i
        });
      }
      continue;
    }

    const listMatch = line.match(/^\s*([-*+]|\d+\.)\s+(.*)$/);
    if (listMatch) {
      const ordered = /^\d+\./.test(listMatch[1]);
      const items = [];
      const listRaw = [];
      while (i < lines.length) {
        const lm = lines[i].match(/^\s*([-*+]|\d+\.)\s+(.*)$/);
        if (!lm) break;
        listRaw.push(lines[i]);
        items.push(lm[2]);
        i++;
      }
      blocks.push({
        type: 'list',
        ordered,
        items,
        raw: listRaw.join('\n'),
        startLine,
        endLine: i
      });
      continue;
    }

    const pLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*```/.test(lines[i]) &&
      !/^#{1,6}\s+/.test(lines[i]) &&
      !/^\s*([-*_])\s*\1\s*\1[\s\1]*$/.test(lines[i]) &&
      !/^\s*>/.test(lines[i]) &&
      !/^\s*([-*+]|\d+\.)\s+/.test(lines[i]) &&
      !(lines[i].indexOf('|') !== -1 && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      pLines.push(lines[i]);
      i++;
    }
    if (pLines.length === 0) {
      pLines.push(lines[i]);
      i++;
    }
    blocks.push({
      type: 'paragraph',
      text: pLines.join(' '),
      raw: pLines.join('\n'),
      startLine,
      endLine: i
    });
  }

  return blocks;
}

function renderCheckboxOrInline(itemText, renderCtx) {
  const cb = itemText.match(/^\[(x|X| )\]\s+(.*)$/);
  if (cb) {
    const checked = cb[1].toLowerCase() === 'x';
    return `<input type="checkbox" disabled ${checked ? 'checked' : ''}> ${renderInlineMarkdown(cb[2], renderCtx)}`;
  }
  return renderInlineMarkdown(itemText, renderCtx);
}

function renderSingleBlock(block, extraClass, renderCtx) {
  const cls = extraClass ? ` class="${extraClass}"` : '';
  if (block.type === 'heading') {
    const lvl = Math.min(6, Math.max(1, block.level));
    return `<h${lvl}${cls}>${renderInlineMarkdown(block.text, renderCtx)}</h${lvl}>`;
  }
  if (block.type === 'paragraph') {
    return `<p${cls}>${renderInlineMarkdown(block.text, renderCtx)}</p>`;
  }
  if (block.type === 'alert') {
    return renderAlertBlock(block.alertKind, renderInlineMarkdown(block.text, renderCtx), extraClass);
  }
  if (block.type === 'blockquote') {
    return `<blockquote${cls}>${renderInlineMarkdown(block.text, renderCtx)}</blockquote>`;
  }
  if (block.type === 'hr') {
    return '<hr>';
  }
  if (block.type === 'code') {
    return `<pre><code${cls}>${escapeHtml(block.code)}</code></pre>`;
  }
  if (block.type === 'list') {
    const tag = block.ordered ? 'ol' : 'ul';
    const lis = block.items.map((it) => `<li>${renderCheckboxOrInline(it, renderCtx)}</li>`).join('');
    return `<${tag}${cls}>${lis}</${tag}>`;
  }
  if (block.type === 'table') {
    const ths = block.header.map((h) => `<th>${renderInlineMarkdown(h, renderCtx)}</th>`).join('');
    const trs = block.rows
      .map((r) => `<tr>${r.map((c) => `<td>${renderInlineMarkdown(c, renderCtx)}</td>`).join('')}</tr>`)
      .join('');
    return `<table class="md-table"><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table>`;
  }
  return `<p>${escapeHtml(block.raw)}</p>`;
}

function diffTables(oldTable, newTable, renderCtx) {
  const ctxBefore = Object.assign({}, renderCtx || {}, { side: 'before' });
  const ctxAfter = Object.assign({}, renderCtx || {}, { side: 'after' });
  const maxCols = Math.max(oldTable.header.length, newTable.header.length);
  const ths = [];
  for (let c = 0; c < maxCols; c++) {
    const oh = oldTable.header[c] || '';
    const nh = newTable.header[c] || '';
    if (oh === nh) {
      ths.push(`<th>${renderInlineMarkdown(nh, ctxAfter)}</th>`);
    } else {
      ths.push(`<th class="tbl-cell-mod">${renderInlineWordDiff(oh, nh).html}</th>`);
    }
  }

  const oldRowKeys = oldTable.rows.map((r) => r.join(' || '));
  const newRowKeys = newTable.rows.map((r) => r.join(' || '));
  const rowEdits = DiffEngine._myersRaw(oldRowKeys, newRowKeys, (a, b) => a === b);

  const trs = [];
  let idx = 0;
  while (idx < rowEdits.length) {
    const ed = rowEdits[idx];
    if (ed.type === 'equal') {
      const row = newTable.rows[ed.bIndex];
      trs.push(`<tr>${row.map((cell) => `<td>${renderInlineMarkdown(cell, ctxAfter)}</td>`).join('')}</tr>`);
      idx++;
    } else if (ed.type === 'delete') {
      const dels = [];
      const inss = [];
      while (idx < rowEdits.length && rowEdits[idx].type === 'delete') { dels.push(oldTable.rows[rowEdits[idx].aIndex]); idx++; }
      while (idx < rowEdits.length && rowEdits[idx].type === 'insert') { inss.push(newTable.rows[rowEdits[idx].bIndex]); idx++; }

      const usedIns = new Set();
      for (let d = 0; d < dels.length; d++) {
        const dRow = dels[d];
        let bestJ = -1;
        let bestScore = 0;
        for (let j = 0; j < inss.length; j++) {
          if (usedIns.has(j)) continue;
          const iRow = inss[j];
          let score = 0;
          if (dRow[0] && iRow[0] && dRow[0] === iRow[0]) score += 0.6;
          const wd = DiffEngine.wordDiff(dRow.join(' '), iRow.join(' '));
          score += wd.similarity * 0.4;
          if (score > bestScore && score >= 0.35) {
            bestScore = score;
            bestJ = j;
          }
        }
        if (bestJ !== -1) {
          usedIns.add(bestJ);
          const mRow = inss[bestJ];
          const cols = Math.max(dRow.length, mRow.length, maxCols);
          const cells = [];
          for (let k = 0; k < cols; k++) {
            const oc = dRow[k] || '';
            const nc = mRow[k] || '';
            if (oc === nc) {
              cells.push(`<td>${renderInlineMarkdown(nc, ctxAfter)}</td>`);
            } else {
              cells.push(`<td class="tbl-cell-mod">${renderInlineWordDiff(oc, nc).html}</td>`);
            }
          }
          trs.push(`<tr>${cells.join('')}</tr>`);
        } else {
          trs.push(`<tr class="tbl-row-del">${dRow.map((cell) => `<td>${renderInlineMarkdown(cell, ctxBefore)}</td>`).join('')}</tr>`);
        }
      }
      for (let j2 = 0; j2 < inss.length; j2++) {
        if (!usedIns.has(j2)) {
          trs.push(`<tr class="tbl-row-add">${inss[j2].map((cell) => `<td>${renderInlineMarkdown(cell, ctxAfter)}</td>`).join('')}</tr>`);
        }
      }
    } else {
      const aRow = newTable.rows[ed.bIndex];
      trs.push(`<tr class="tbl-row-add">${aRow.map((cell) => `<td>${renderInlineMarkdown(cell, ctxAfter)}</td>`).join('')}</tr>`);
      idx++;
    }
  }

  return `<table class="md-table"><thead><tr>${ths.join('')}</tr></thead><tbody>${trs.join('')}</tbody></table>`;
}

function diffLists(oldList, newList, renderCtx) {
  const ctxBefore = Object.assign({}, renderCtx || {}, { side: 'before' });
  const ctxAfter = Object.assign({}, renderCtx || {}, { side: 'after' });
  const tag = newList.ordered ? 'ol' : 'ul';
  const edits = DiffEngine._myersRaw(oldList.items, newList.items, (a, b) => a === b);
  const lis = [];
  let idx = 0;
  while (idx < edits.length) {
    const ed = edits[idx];
    if (ed.type === 'equal') {
      lis.push(`<li>${renderCheckboxOrInline(newList.items[ed.bIndex], ctxAfter)}</li>`);
      idx++;
    } else if (ed.type === 'delete') {
      const dels = [];
      const inss = [];
      while (idx < edits.length && edits[idx].type === 'delete') { dels.push(oldList.items[edits[idx].aIndex]); idx++; }
      while (idx < edits.length && edits[idx].type === 'insert') { inss.push(newList.items[edits[idx].bIndex]); idx++; }
      const pairs = Math.min(dels.length, inss.length);
      for (let p = 0; p < pairs; p++) {
        const wd = renderInlineWordDiff(dels[p], inss[p]);
        if (wd.similarity >= 0.3) {
          lis.push(`<li>${wd.html}</li>`);
        } else {
          lis.push(`<li><del class="md-del">${renderCheckboxOrInline(dels[p], ctxBefore)}</del></li>`);
          lis.push(`<li><ins class="md-ins">${renderCheckboxOrInline(inss[p], ctxAfter)}</ins></li>`);
        }
      }
      for (let p2 = pairs; p2 < dels.length; p2++) {
        lis.push(`<li><del class="md-del">${renderCheckboxOrInline(dels[p2], ctxBefore)}</del></li>`);
      }
      for (let p3 = pairs; p3 < inss.length; p3++) {
        lis.push(`<li><ins class="md-ins">${renderCheckboxOrInline(inss[p3], ctxAfter)}</ins></li>`);
      }
    } else {
      lis.push(`<li><ins class="md-ins">${renderCheckboxOrInline(newList.items[ed.bIndex], ctxAfter)}</ins></li>`);
      idx++;
    }
  }
  return `<${tag}>${lis.join('')}</${tag}>`;
}

function renderImageDiffGrid(oldBlk, newBlk, renderCtx) {
  const ctxBefore = Object.assign({}, renderCtx || {}, { side: 'before' });
  const ctxAfter = Object.assign({}, renderCtx || {}, { side: 'after' });
  const beforeLbl = (renderCtx && renderCtx.beforeLabel) || 'Base';
  const afterLbl = (renderCtx && renderCtx.afterLabel) || 'Actual';
  return `<div class="md-img-diff-grid">` +
    `<div class="md-img-diff-col is-before"><div class="md-img-diff-label">${escapeHtml(beforeLbl)}</div>${renderSingleBlock(oldBlk, '', ctxBefore)}</div>` +
    `<div class="md-img-diff-col is-after"><div class="md-img-diff-label">${escapeHtml(afterLbl)}</div>${renderSingleBlock(newBlk, '', ctxAfter)}</div>` +
  `</div>`;
}

function renderModifiedBlockPair(oldBlk, newBlk, renderCtx) {
  if (
    (containsImageSyntax(oldBlk.raw) || containsImageSyntax(newBlk.raw)) &&
    (oldBlk.type === 'paragraph' || oldBlk.type === 'blockquote') &&
    (newBlk.type === 'paragraph' || newBlk.type === 'blockquote')
  ) {
    return renderImageDiffGrid(oldBlk, newBlk, renderCtx);
  }
  if (oldBlk.type === 'heading' && newBlk.type === 'heading') {
    const lvl = Math.min(6, Math.max(1, newBlk.level));
    return `<h${lvl}>${renderInlineWordDiff(oldBlk.text, newBlk.text).html}</h${lvl}>`;
  }
  if (oldBlk.type === 'paragraph' && newBlk.type === 'paragraph') {
    return `<p>${renderInlineWordDiff(oldBlk.text, newBlk.text).html}</p>`;
  }
  if (oldBlk.type === 'alert' && newBlk.type === 'alert') {
    return renderAlertBlock(newBlk.alertKind, renderInlineWordDiff(oldBlk.text, newBlk.text).html, '');
  }
  if (oldBlk.type === 'blockquote' && newBlk.type === 'blockquote') {
    return `<blockquote>${renderInlineWordDiff(oldBlk.text, newBlk.text).html}</blockquote>`;
  }
  if (oldBlk.type === 'table' && newBlk.type === 'table') {
    return diffTables(oldBlk, newBlk, renderCtx);
  }
  if (oldBlk.type === 'list' && newBlk.type === 'list') {
    return diffLists(oldBlk, newBlk, renderCtx);
  }
  if (oldBlk.type === 'code' && newBlk.type === 'code') {
    return `<pre><code>${renderInlineWordDiff(oldBlk.code, newBlk.code).html}</code></pre>`;
  }
  const ctxBefore = Object.assign({}, renderCtx || {}, { side: 'before' });
  const ctxAfter = Object.assign({}, renderCtx || {}, { side: 'after' });
  return `<div class="md-deleted-text">${renderSingleBlock(oldBlk, '', ctxBefore)}</div><div>${renderSingleBlock(newBlk, '', ctxAfter)}</div>`;
}

function makeExcerpt(block) {
  const firstLine = String(block.raw || '').split('\n')[0] || '';
  return firstLine.slice(0, 160);
}

function diffMarkdownBlocks(oldMd, newMd, renderCtx) {
  const ctx = renderCtx || {};
  const ctxAfter = Object.assign({}, ctx, { side: 'after' });

  // Baseline-only mode: clean rendered Markdown without diff highlights
  if (ctx.baselineOnly) {
    const blocks = parseMarkdownBlocks(newMd);
    return blocks.map((nb, idx) => ({
      blockIndex: idx,
      status: 'equal',
      type: nb.type,
      side: 'after',
      startLine: nb.startLine,
      endLine: nb.endLine,
      excerpt: makeExcerpt(nb),
      html: renderSingleBlock(nb, '', ctxAfter)
    }));
  }

  const oldBlocks = parseMarkdownBlocks(oldMd);
  const newBlocks = parseMarkdownBlocks(newMd);
  const ctxBefore = Object.assign({}, ctx, { side: 'before' });
  const oldKeys = oldBlocks.map((b) => `${b.type}:${b.raw}`);
  const newKeys = newBlocks.map((b) => `${b.type}:${b.raw}`);
  const edits = DiffEngine._myersRaw(oldKeys, newKeys, (a, b) => a === b);

  const out = [];
  let blkIndex = 0;
  let i = 0;

  while (i < edits.length) {
    const ed = edits[i];
    if (ed.type === 'equal') {
      const obEq = oldBlocks[ed.aIndex];
      const nb = newBlocks[ed.bIndex];
      const assetChanged = hasChangedImageAsset(nb.raw, ctx);
      out.push({
        blockIndex: blkIndex++,
        status: assetChanged ? 'modified' : 'equal',
        type: nb.type,
        side: 'after',
        startLine: nb.startLine,
        endLine: nb.endLine,
        excerpt: makeExcerpt(nb),
        html: assetChanged ? renderImageDiffGrid(obEq, nb, ctx) : renderSingleBlock(nb, '', ctxAfter)
      });
      i++;
    } else if (ed.type === 'delete') {
      const dels = [];
      const inss = [];
      while (i < edits.length && edits[i].type === 'delete') { dels.push(oldBlocks[edits[i].aIndex]); i++; }
      while (i < edits.length && edits[i].type === 'insert') { inss.push(newBlocks[edits[i].bIndex]); i++; }

      const nD = dels.length;
      const nI = inss.length;
      const simMatrix = [];
      const singleTablePair = (
        dels.filter((b) => b.type === 'table').length === 1 &&
        inss.filter((b) => b.type === 'table').length === 1
      );
      for (let dIdx = 0; dIdx < nD; dIdx++) {
        simMatrix[dIdx] = [];
        for (let jIdx = 0; jIdx < nI; jIdx++) {
          let sVal = -1;
          if (dels[dIdx].type === inss[jIdx].type) {
            const sim = DiffEngine.wordDiff(dels[dIdx].raw, inss[jIdx].raw).similarity;
            if (sim >= 0.35 || (dels[dIdx].type === 'table' && singleTablePair)) {
              sVal = Math.max(sim, 0.35);
            }
          }
          simMatrix[dIdx][jIdx] = sVal;
        }
      }

      const dp = [];
      for (let r = 0; r <= nD; r++) dp[r] = new Float64Array(nI + 1);
      for (let r2 = nD - 1; r2 >= 0; r2--) {
        for (let c2 = nI - 1; c2 >= 0; c2--) {
          let best = Math.max(dp[r2 + 1][c2], dp[r2][c2 + 1]);
          if (simMatrix[r2][c2] >= 0) {
            const cand = simMatrix[r2][c2] + 0.001 + dp[r2 + 1][c2 + 1];
            if (cand > best) best = cand;
          }
          dp[r2][c2] = best;
        }
      }

      const matchedPairs = [];
      let pr = 0;
      let pc = 0;
      while (pr < nD && pc < nI) {
        if (simMatrix[pr][pc] >= 0 && Math.abs(dp[pr][pc] - (simMatrix[pr][pc] + 0.001 + dp[pr + 1][pc + 1])) < 1e-9) {
          matchedPairs.push([pr, pc]);
          pr++;
          pc++;
        } else if (dp[pr + 1][pc] >= dp[pr][pc + 1]) {
          pr++;
        } else {
          pc++;
        }
      }

      let dc = 0;
      let jc = 0;
      for (let mp = 0; mp <= matchedPairs.length; mp++) {
        const dStop = mp < matchedPairs.length ? matchedPairs[mp][0] : nD;
        const jStop = mp < matchedPairs.length ? matchedPairs[mp][1] : nI;

        while (dc < dStop) {
          const ob = dels[dc++];
          out.push({
            blockIndex: blkIndex++,
            status: 'deleted',
            type: ob.type,
            side: 'before',
            startLine: ob.startLine,
            endLine: ob.endLine,
            excerpt: makeExcerpt(ob),
            html: renderSingleBlock(ob, 'md-deleted-text', ctxBefore)
          });
        }
        while (jc < jStop) {
          const ab = inss[jc++];
          out.push({
            blockIndex: blkIndex++,
            status: 'added',
            type: ab.type,
            side: 'after',
            startLine: ab.startLine,
            endLine: ab.endLine,
            excerpt: makeExcerpt(ab),
            html: renderSingleBlock(ab, '', ctxAfter)
          });
        }
        if (mp < matchedPairs.length) {
          const mob = dels[dc++];
          const mnb = inss[jc++];
          out.push({
            blockIndex: blkIndex++,
            status: 'modified',
            type: mnb.type,
            side: 'after',
            startLine: mnb.startLine,
            endLine: mnb.endLine,
            oldStartLine: mob.startLine,
            excerpt: makeExcerpt(mnb),
            html: renderModifiedBlockPair(mob, mnb, ctx)
          });
        }
      }
    } else {
      const addBlk = newBlocks[ed.bIndex];
      out.push({
        blockIndex: blkIndex++,
        status: 'added',
        type: addBlk.type,
        side: 'after',
        startLine: addBlk.startLine,
        endLine: addBlk.endLine,
        excerpt: makeExcerpt(addBlk),
        html: renderSingleBlock(addBlk, '', ctxAfter)
      });
      i++;
    }
  }
  return out;
}

function buildVisualHunks(blocks, contextBlocks) {
  const ctx = typeof contextBlocks === 'number' ? contextBlocks : 1;
  const changeIndices = [];
  for (let i = 0; i < blocks.length; i++) {
    if (blocks[i].status !== 'equal') changeIndices.push(i);
  }
  if (changeIndices.length === 0) {
    return blocks.length > 0 ? [{ type: 'collapsed', id: 'vhunk_0', count: blocks.length, blocks: blocks.slice() }] : [];
  }

  const keep = new Uint8Array(blocks.length);
  for (let c = 0; c < changeIndices.length; c++) {
    const idx = changeIndices[c];
    const from = Math.max(0, idx - ctx);
    const to = Math.min(blocks.length - 1, idx + ctx);
    for (let k = from; k <= to; k++) keep[k] = 1;
  }

  const items = [];
  let j = 0;
  let hunkCounter = 0;
  while (j < blocks.length) {
    if (keep[j]) {
      items.push({ type: 'block', block: blocks[j] });
      j++;
    } else {
      const collapsedBlocks = [];
      while (j < blocks.length && !keep[j]) {
        collapsedBlocks.push(blocks[j]);
        j++;
      }
      if (collapsedBlocks.length < 2) {
        for (let x = 0; x < collapsedBlocks.length; x++) {
          items.push({ type: 'block', block: collapsedBlocks[x] });
        }
      } else {
        items.push({
          type: 'collapsed',
          id: `vhunk_${hunkCounter++}`,
          count: collapsedBlocks.length,
          blocks: collapsedBlocks
        });
      }
    }
  }
  return items;
}

export const MarkdownVisualDiff = {
  escapeHtml,
  sanitizeUrl,
  resolveImageSrc,
  renderInlineMarkdown,
  renderInlineWordDiff,
  parseMarkdownBlocks,
  diffTables,
  diffMarkdownBlocks,
  buildVisualHunks
};
