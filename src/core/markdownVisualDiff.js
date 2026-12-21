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
  const cls = `md-alert md-alert-${alertKind} md-callout md-callout-${alertKind}${extraClass ? ` ${extraClass}` : ''}`;
  return `<div class="${cls}"><div class="md-alert-title md-callout-title">${info.icon} ${info.label}</div><div class="md-alert-body md-callout-body">${bodyHtml}</div></div>`;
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

function parseInlineRuns(rawText) {
  const s = String(rawText == null ? '' : rawText);
  const runs = [];
  const re = /`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|~~([^~]+)~~|\*([^*]+)\*/g;
  let last = 0;
  let m;
  while ((m = re.exec(s)) !== null) {
    if (m.index > last) {
      runs.push({ text: s.slice(last, m.index), style: null });
    }
    if (m[1] != null) {
      runs.push({ text: m[1], style: { code: true } });
    } else if (m[2] != null) {
      runs.push({ text: m[2], style: { href: sanitizeUrl(m[3]) } });
    } else if (m[4] != null) {
      runs.push({ text: m[4], style: { bold: true } });
    } else if (m[5] != null) {
      runs.push({ text: m[5], style: { strike: true } });
    } else if (m[6] != null) {
      runs.push({ text: m[6], style: { italic: true } });
    }
    last = re.lastIndex;
  }
  if (last < s.length) {
    runs.push({ text: s.slice(last), style: null });
  }
  return runs;
}

function tokensFromInlineRuns(runs) {
  const tokens = [];
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i];
    const words = DiffEngine.tokenizeWords(r.text);
    const styleKey = r.style
      ? (r.style.code ? 'c' : r.style.bold ? 'b' : r.style.italic ? 'i' : r.style.strike ? 's' : `a:${r.style.href}`)
      : '';
    for (let w = 0; w < words.length; w++) {
      tokens.push({ word: words[w], style: r.style, styleKey });
    }
  }
  return tokens;
}

function wrapStyledText(escapedText, style) {
  if (!style) return escapedText;
  if (style.code) return `<code>${escapedText}</code>`;
  if (style.bold) return `<strong>${escapedText}</strong>`;
  if (style.italic) return `<em>${escapedText}</em>`;
  if (style.strike) return `<del>${escapedText}</del>`;
  if (style.href) return `<a href="${style.href}" target="_blank" rel="noopener noreferrer">${escapedText}</a>`;
  return escapedText;
}

function renderStyledTokens(tokens) {
  if (!tokens || tokens.length === 0) return '';
  const out = [];
  let grpStyle = tokens[0].style;
  let grpKey = tokens[0].styleKey;
  let grpBuf = tokens[0].word;
  for (let i = 1; i < tokens.length; i++) {
    if (tokens[i].styleKey === grpKey) {
      grpBuf += tokens[i].word;
    } else {
      out.push(wrapStyledText(escapeHtml(grpBuf), grpStyle));
      grpStyle = tokens[i].style;
      grpKey = tokens[i].styleKey;
      grpBuf = tokens[i].word;
    }
  }
  out.push(wrapStyledText(escapeHtml(grpBuf), grpStyle));
  return out.join('');
}

function renderInlineWordDiff(oldRaw, newRaw) {
  const wd = DiffEngine.wordDiff(oldRaw, newRaw);
  const a = tokensFromInlineRuns(parseInlineRuns(oldRaw));
  const b = tokensFromInlineRuns(parseInlineRuns(newRaw));
  const edits = DiffEngine._myersRaw(a, b, (x, y) => x.word === y.word);
  const out = [];
  let eqBuf = [];
  let delBuf = [];
  let insBuf = [];

  function flushEqual() {
    if (eqBuf.length > 0) {
      out.push(renderStyledTokens(eqBuf));
      eqBuf = [];
    }
  }

  function flushPending() {
    if (delBuf.length > 0) {
      out.push(`<del class="md-del">${renderStyledTokens(delBuf)}</del>`);
      delBuf = [];
    }
    if (insBuf.length > 0) {
      out.push(`<ins class="md-ins">${renderStyledTokens(insBuf)}</ins>`);
      insBuf = [];
    }
  }

  for (let i = 0; i < edits.length; i++) {
    const ed = edits[i];
    if (ed.type === 'equal') {
      flushPending();
      eqBuf.push(b[ed.bIndex]);
    } else if (ed.type === 'delete') {
      flushEqual();
      delBuf.push(a[ed.aIndex]);
    } else {
      flushEqual();
      insBuf.push(b[ed.bIndex]);
    }
  }
  flushEqual();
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

function parseFrontmatterFields(fmLines) {
  const fields = [];
  for (let i = 0; i < fmLines.length; i++) {
    const ln = fmLines[i];
    if (!ln.trim() || /^\s*#/.test(ln)) continue;
    const kv = ln.match(/^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/);
    if (kv) {
      fields.push({ key: kv[1], value: kv[2].trim() });
    } else if (fields.length > 0) {
      const prev = fields[fields.length - 1];
      prev.value = prev.value ? `${prev.value} ${ln.trim()}` : ln.trim();
    }
  }
  return fields;
}

function parseMarkdownBlocks(md) {
  const norm = DiffEngine.normalizeLineEndings(md);
  if (!norm.trim()) return [];
  const lines = norm.split('\n');
  const blocks = [];
  let i = 0;

  // YAML Frontmatter (only at start of document)
  if (lines.length >= 3 && lines[0].trim() === '---') {
    let fmEnd = -1;
    let hasKv = false;
    const maxScan = Math.min(lines.length - 1, 100);
    for (let fi = 1; fi <= maxScan; fi++) {
      const tLine = lines[fi].trim();
      if (tLine === '---' || tLine === '...') {
        fmEnd = fi;
        break;
      }
      if (/^[A-Za-z0-9_.-]+\s*:/.test(lines[fi])) hasKv = true;
    }
    if (fmEnd > 1 && hasKv) {
      const fmBody = lines.slice(1, fmEnd);
      blocks.push({
        type: 'frontmatter',
        fields: parseFrontmatterFields(fmBody),
        raw: lines.slice(0, fmEnd + 1).join('\n'),
        startLine: 1,
        endLine: fmEnd + 1
      });
      i = fmEnd + 1;
    }
  }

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

    const listMatch = line.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
    if (listMatch) {
      const ordered = /^\d+\./.test(listMatch[2]);
      const items = [];
      const itemMeta = [];
      const listRaw = [];
      while (i < lines.length) {
        const curLn = lines[i];
        const lm = curLn.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
        if (lm) {
          const indent = lm[1].replace(/\t/g, '  ').length;
          const itemOrd = /^\d+\./.test(lm[2]);
          listRaw.push(curLn);
          items.push(lm[3]);
          itemMeta.push({ indent, ordered: itemOrd, text: lm[3] });
          i++;
          continue;
        }
        if (
          curLn.trim() &&
          /^\s{2,}\S/.test(curLn) &&
          itemMeta.length > 0 &&
          !/^\s*```/.test(curLn) &&
          !/^\s*>/.test(curLn)
        ) {
          const cont = curLn.trim();
          listRaw.push(curLn);
          items[items.length - 1] += ` ${cont}`;
          itemMeta[itemMeta.length - 1].text += ` ${cont}`;
          i++;
          continue;
        }
        break;
      }
      blocks.push({
        type: 'list',
        ordered,
        items,
        itemMeta,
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

function renderListNodes(itemObjs, startIdx, baseIndent, isOrdered, renderCtx, extraClass, renderItemHtmlFn) {
  const tag = isOrdered ? 'ol' : 'ul';
  const cls = extraClass ? ` class="${extraClass}"` : '';
  let html = `<${tag}${cls}>`;
  let i = startIdx;
  let openedLi = false;
  while (i < itemObjs.length) {
    const cur = itemObjs[i];
    if (cur.indent < baseIndent) break;
    if (cur.indent > baseIndent) {
      const sub = renderListNodes(itemObjs, i, cur.indent, cur.ordered, renderCtx, '', renderItemHtmlFn);
      if (!openedLi) { html += '<li>'; openedLi = true; }
      html += sub.html;
      i = sub.nextIdx;
      continue;
    }
    if (openedLi) { html += '</li>'; openedLi = false; }
    html += `<li>${renderItemHtmlFn(cur, renderCtx)}`;
    openedLi = true;
    i++;
  }
  if (openedLi) html += '</li>';
  html += `</${tag}>`;
  return { html, nextIdx: i };
}

function renderFrontmatterHtml(fields) {
  const rows = (fields || [])
    .map((f) => `<tr><th>${escapeHtml(f.key)}</th><td>${escapeHtml(f.value)}</td></tr>`)
    .join('');
  return `<div class="md-frontmatter"><div class="md-frontmatter-title">YAML Frontmatter</div><table class="md-table md-frontmatter-table"><tbody>${rows}</tbody></table></div>`;
}

function renderCodeBlockHtml(lang, codeHtml, extraClass, isDiff) {
  const cls = extraClass ? ` class="${extraClass}"` : '';
  const preCls = isDiff ? ' class="md-code-diff"' : '';
  const inner = `<pre${preCls}><code${cls}>${codeHtml}</code></pre>`;
  if (!lang) return inner;
  return `<div class="md-code-wrap"><div class="md-code-lang">${escapeHtml(lang)}</div>${inner}</div>`;
}

function renderSingleBlock(block, extraClass, renderCtx) {
  const cls = extraClass ? ` class="${extraClass}"` : '';
  if (block.type === 'frontmatter') {
    return renderFrontmatterHtml(block.fields);
  }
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
    return renderCodeBlockHtml(block.lang, escapeHtml(block.code), extraClass, false);
  }
  if (block.type === 'list') {
    const metaList = block.itemMeta && block.itemMeta.length === block.items.length
      ? block.itemMeta
      : block.items.map((it) => ({ indent: 0, ordered: block.ordered, text: it }));
    if (metaList.length === 0) {
      const emptyTag = block.ordered ? 'ol' : 'ul';
      return `<${emptyTag}${cls}></${emptyTag}>`;
    }
    return renderListNodes(metaList, 0, metaList[0].indent, block.ordered, renderCtx, extraClass, (item, ctx) =>
      renderCheckboxOrInline(item.text, ctx)
    ).html;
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
  const oldMeta = oldList.itemMeta && oldList.itemMeta.length === oldList.items.length
    ? oldList.itemMeta
    : oldList.items.map((it) => ({ indent: 0, ordered: oldList.ordered, text: it }));
  const newMeta = newList.itemMeta && newList.itemMeta.length === newList.items.length
    ? newList.itemMeta
    : newList.items.map((it) => ({ indent: 0, ordered: newList.ordered, text: it }));
  const edits = DiffEngine._myersRaw(oldList.items, newList.items, (a, b) => a === b);
  const nodes = [];
  let idx = 0;
  while (idx < edits.length) {
    const ed = edits[idx];
    if (ed.type === 'equal') {
      const eqMeta = newMeta[ed.bIndex];
      nodes.push({
        indent: eqMeta.indent,
        ordered: eqMeta.ordered,
        html: renderCheckboxOrInline(newList.items[ed.bIndex], ctxAfter)
      });
      idx++;
    } else if (ed.type === 'delete') {
      const delIndices = [];
      const insIndices = [];
      while (idx < edits.length && edits[idx].type === 'delete') { delIndices.push(edits[idx].aIndex); idx++; }
      while (idx < edits.length && edits[idx].type === 'insert') { insIndices.push(edits[idx].bIndex); idx++; }
      const pairs = Math.min(delIndices.length, insIndices.length);
      for (let p = 0; p < pairs; p++) {
        const di = delIndices[p];
        const ii = insIndices[p];
        const wd = renderInlineWordDiff(oldList.items[di], newList.items[ii]);
        if (wd.similarity >= 0.3) {
          nodes.push({ indent: newMeta[ii].indent, ordered: newMeta[ii].ordered, html: wd.html });
        } else {
          nodes.push({
            indent: oldMeta[di].indent,
            ordered: oldMeta[di].ordered,
            html: `<del class="md-del">${renderCheckboxOrInline(oldList.items[di], ctxBefore)}</del>`
          });
          nodes.push({
            indent: newMeta[ii].indent,
            ordered: newMeta[ii].ordered,
            html: `<ins class="md-ins">${renderCheckboxOrInline(newList.items[ii], ctxAfter)}</ins>`
          });
        }
      }
      for (let p2 = pairs; p2 < delIndices.length; p2++) {
        const di2 = delIndices[p2];
        nodes.push({
          indent: oldMeta[di2].indent,
          ordered: oldMeta[di2].ordered,
          html: `<del class="md-del">${renderCheckboxOrInline(oldList.items[di2], ctxBefore)}</del>`
        });
      }
      for (let p3 = pairs; p3 < insIndices.length; p3++) {
        const ii2 = insIndices[p3];
        nodes.push({
          indent: newMeta[ii2].indent,
          ordered: newMeta[ii2].ordered,
          html: `<ins class="md-ins">${renderCheckboxOrInline(newList.items[ii2], ctxAfter)}</ins>`
        });
      }
    } else {
      const insMeta = newMeta[ed.bIndex];
      nodes.push({
        indent: insMeta.indent,
        ordered: insMeta.ordered,
        html: `<ins class="md-ins">${renderCheckboxOrInline(newList.items[ed.bIndex], ctxAfter)}</ins>`
      });
      idx++;
    }
  }
  if (nodes.length === 0) {
    const emptyTag = newList.ordered ? 'ol' : 'ul';
    return `<${emptyTag}></${emptyTag}>`;
  }
  return renderListNodes(nodes, 0, nodes[0].indent, newList.ordered, renderCtx, '', (n) => n.html).html;
}

function diffFrontmatter(oldFm, newFm) {
  const oldMap = Object.create(null);
  const newMap = Object.create(null);
  const keys = [];
  (oldFm.fields || []).forEach((f) => {
    oldMap[f.key] = f.value;
    if (keys.indexOf(f.key) === -1) keys.push(f.key);
  });
  (newFm.fields || []).forEach((f) => {
    newMap[f.key] = f.value;
    if (keys.indexOf(f.key) === -1) keys.push(f.key);
  });
  const rows = keys.map((k) => {
    const inOld = Object.prototype.hasOwnProperty.call(oldMap, k);
    const inNew = Object.prototype.hasOwnProperty.call(newMap, k);
    if (!inOld && inNew) {
      return `<tr class="tbl-row-add"><th>${escapeHtml(k)}</th><td><ins class="md-ins">${escapeHtml(newMap[k])}</ins></td></tr>`;
    }
    if (inOld && !inNew) {
      return `<tr class="tbl-row-del"><th>${escapeHtml(k)}</th><td><del class="md-del">${escapeHtml(oldMap[k])}</del></td></tr>`;
    }
    if (oldMap[k] !== newMap[k]) {
      return `<tr><th>${escapeHtml(k)}</th><td class="tbl-cell-mod">${renderInlineWordDiff(oldMap[k], newMap[k]).html}</td></tr>`;
    }
    return `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(newMap[k])}</td></tr>`;
  }).join('');
  return `<div class="md-frontmatter"><div class="md-frontmatter-title">YAML Frontmatter</div><table class="md-table md-frontmatter-table"><tbody>${rows}</tbody></table></div>`;
}

function diffCodeBlock(oldBlk, newBlk) {
  const ops = DiffEngine.diffLines(oldBlk.code || '', newBlk.code || '');
  const linesHtml = ops.map((op) => {
    if (op.type === 'delete') return `<span class="md-code-line is-del">- ${escapeHtml(op.text)}</span>`;
    if (op.type === 'insert') return `<span class="md-code-line is-add">+ ${escapeHtml(op.text)}</span>`;
    return `<span class="md-code-line is-eq">  ${escapeHtml(op.text)}</span>`;
  }).join('\n');
  const lang = newBlk.lang || oldBlk.lang || '';
  return renderCodeBlockHtml(lang, linesHtml, '', true);
}

function renderImageDiffGrid(oldBlk, newBlk, renderCtx) {
  const ctxBefore = Object.assign({}, renderCtx || {}, { side: 'before' });
  const ctxAfter = Object.assign({}, renderCtx || {}, { side: 'after' });
  const beforeLbl = (renderCtx && renderCtx.beforeLabel) || 'Base';
  const afterLbl = (renderCtx && renderCtx.afterLabel) || 'Actual';
  return `<div class="md-img-diff-grid">` +
    `<div class="md-img-diff-col is-before"><div class="md-img-diff-label">${escapeHtml(beforeLbl)}</div>${renderSingleBlock(oldBlk, '', ctxBefore)}</div>` +
    `<div class="md-img-diff-col is-after"><div class="md-img-diff-label">${escapeHtml(afterLbl)}</div>${renderSingleBlock(newBlk, '', ctxAfter)}</div>` +
    `<div class="md-img-diff-hint">🔍 Haz clic en la imagen para abrir el comparador interactivo (cortina / opacidad)</div>` +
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
  if (oldBlk.type === 'frontmatter' && newBlk.type === 'frontmatter') {
    return diffFrontmatter(oldBlk, newBlk);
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
    return diffCodeBlock(oldBlk, newBlk);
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
    return blocks.map((nb, idx) => {
      const singleHtml = renderSingleBlock(nb, '', ctxAfter);
      return {
        blockIndex: idx,
        status: 'equal',
        type: nb.type,
        level: nb.level || null,
        text: nb.type === 'heading' ? nb.text : undefined,
        side: 'after',
        startLine: nb.startLine,
        endLine: nb.endLine,
        excerpt: makeExcerpt(nb),
        html: singleHtml,
        cleanHtml: singleHtml
      };
    });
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
      const singleHtml = renderSingleBlock(nb, '', ctxAfter);
      out.push({
        blockIndex: blkIndex++,
        status: assetChanged ? 'modified' : 'equal',
        type: nb.type,
        level: nb.level || null,
        text: nb.type === 'heading' ? nb.text : undefined,
        side: 'after',
        startLine: nb.startLine,
        endLine: nb.endLine,
        excerpt: makeExcerpt(nb),
        html: assetChanged ? renderImageDiffGrid(obEq, nb, ctx) : singleHtml,
        cleanHtml: singleHtml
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
            level: ob.level || null,
            text: ob.type === 'heading' ? ob.text : undefined,
            side: 'before',
            startLine: ob.startLine,
            endLine: ob.endLine,
            excerpt: makeExcerpt(ob),
            html: renderSingleBlock(ob, 'md-deleted-text', ctxBefore),
            cleanHtml: ''
          });
        }
        while (jc < jStop) {
          const ab = inss[jc++];
          const addHtml = renderSingleBlock(ab, '', ctxAfter);
          out.push({
            blockIndex: blkIndex++,
            status: 'added',
            type: ab.type,
            level: ab.level || null,
            text: ab.type === 'heading' ? ab.text : undefined,
            side: 'after',
            startLine: ab.startLine,
            endLine: ab.endLine,
            excerpt: makeExcerpt(ab),
            html: addHtml,
            cleanHtml: addHtml
          });
        }
        if (mp < matchedPairs.length) {
          const mob = dels[dc++];
          const mnb = inss[jc++];
          out.push({
            blockIndex: blkIndex++,
            status: 'modified',
            type: mnb.type,
            level: mnb.level || null,
            text: mnb.type === 'heading' ? mnb.text : undefined,
            side: 'after',
            startLine: mnb.startLine,
            endLine: mnb.endLine,
            oldStartLine: mob.startLine,
            excerpt: makeExcerpt(mnb),
            html: renderModifiedBlockPair(mob, mnb, ctx),
            cleanHtml: renderSingleBlock(mnb, '', ctxAfter)
          });
        }
      }
    } else {
      const addBlk = newBlocks[ed.bIndex];
      const addBlkHtml = renderSingleBlock(addBlk, '', ctxAfter);
      out.push({
        blockIndex: blkIndex++,
        status: 'added',
        type: addBlk.type,
        level: addBlk.level || null,
        text: addBlk.type === 'heading' ? addBlk.text : undefined,
        side: 'after',
        startLine: addBlk.startLine,
        endLine: addBlk.endLine,
        excerpt: makeExcerpt(addBlk),
        html: addBlkHtml,
        cleanHtml: addBlkHtml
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

function extractToc(blocks, commentsByBlock, isResolvedFn) {
  const entries = [];
  let cur = null;
  const list = blocks || [];
  const byBlk = commentsByBlock || {};
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    if (b.type === 'heading' && b.status !== 'deleted') {
      const level = b.level || 1;
      if (level <= 4) {
        cur = {
          blockIndex: b.blockIndex,
          level,
          text: b.text || String(b.excerpt || '').replace(/^#{1,6}\s+/, '').trim(),
          startLine: b.startLine,
          hasChanges: b.status !== 'equal',
          openComments: 0,
          blockers: 0
        };
        entries.push(cur);
      }
    } else if (cur && b.status !== 'equal') {
      cur.hasChanges = true;
    }
    if (cur) {
      const bComments = byBlk[b.blockIndex] || [];
      for (let j = 0; j < bComments.length; j++) {
        const cm = bComments[j];
        if (typeof isResolvedFn === 'function' && isResolvedFn(cm.id)) continue;
        cur.openComments++;
        if (cm.category === 'blocker') cur.blockers++;
      }
    }
  }
  return entries;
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
  buildVisualHunks,
  extractToc
};
