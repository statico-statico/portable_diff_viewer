/* ========================================================================
 * MARKDOWN VISUAL DIFF ENGINE (Safe Parser + Semantic Block & Table Diff)
 * ======================================================================== */

import { DiffEngine } from './diffEngine.js';
import { normalizeTokenMap, parseInlineTokens, parseMarkdownTokens } from './markdownAst.js';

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

function extractInlinePlainText(children) {
  if (!children || children.length === 0) return '';
  let out = '';
  for (let i = 0; i < children.length; i++) {
    const tok = children[i];
    if (tok.type === 'text' || tok.type === 'code_inline' || tok.type === 'html_inline') {
      out += tok.content;
    } else if (tok.type === 'softbreak' || tok.type === 'hardbreak') {
      out += ' ';
    } else if (tok.type === 'image') {
      out += extractInlinePlainText(tok.children || []);
    }
  }
  return out;
}

function tryRenderSafeImgTag(attrRaw, renderCtx) {
  const cleanAttr = String(attrRaw || '').replace(/\/\s*$/, '');
  const attrs = Object.create(null);
  const attrRe = /\b([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = attrRe.exec(cleanAttr)) !== null) {
    const name = m[1].toLowerCase();
    // Reject any tag carrying inline event handlers (onerror, onload, etc.) so it stays escaped as inert text.
    if (name.startsWith('on')) return null;
    attrs[name] = m[2] != null ? m[2] : (m[3] != null ? m[3] : (m[4] || ''));
  }
  if (!attrs.src) return null;
  return buildImageTagHtml(attrs.src, attrs.alt || '', attrs.title || '', attrs.width || '', attrs.height || '', renderCtx);
}

function renderTextWithSafeImages(text, renderCtx) {
  const raw = String(text == null ? '' : text);
  if (raw.indexOf('<') === -1) return escapeHtml(raw);
  const imgRe = /<img\s+((?:"[^"]*"|'[^']*'|[^'">])+?)>/gi;
  let last = 0;
  let out = '';
  let m;
  while ((m = imgRe.exec(raw)) !== null) {
    if (m.index > last) out += escapeHtml(raw.slice(last, m.index));
    const renderedImg = tryRenderSafeImgTag(m[1], renderCtx);
    out += renderedImg != null ? renderedImg : escapeHtml(m[0]);
    last = imgRe.lastIndex;
  }
  if (last === 0) return escapeHtml(raw);
  if (last < raw.length) out += escapeHtml(raw.slice(last));
  return out;
}

function renderInlineTokens(children, renderCtx) {
  if (!children || children.length === 0) return '';
  const out = [];
  for (let i = 0; i < children.length; i++) {
    const tok = children[i];
    switch (tok.type) {
      case 'text':
        out.push(renderTextWithSafeImages(tok.content, renderCtx));
        break;
      case 'code_inline':
        out.push(`<code>${escapeHtml(tok.content)}</code>`);
        break;
      case 'softbreak':
        out.push(' ');
        break;
      case 'hardbreak':
        out.push('<br>');
        break;
      case 'strong_open':
        out.push('<strong>');
        break;
      case 'strong_close':
        out.push('</strong>');
        break;
      case 'em_open':
        out.push('<em>');
        break;
      case 'em_close':
        out.push('</em>');
        break;
      case 's_open':
        out.push('<del>');
        break;
      case 's_close':
        out.push('</del>');
        break;
      case 'link_open': {
        const safeHref = sanitizeUrl(tok.attrGet('href') || '');
        out.push(`<a href="${safeHref}" target="_blank" rel="noopener noreferrer">`);
        break;
      }
      case 'link_close':
        out.push('</a>');
        break;
      case 'image': {
        const src = tok.attrGet('src') || '';
        const title = tok.attrGet('title') || '';
        const alt = extractInlinePlainText(tok.children || []);
        out.push(buildImageTagHtml(src, alt, title, '', '', renderCtx));
        break;
      }
      case 'html_inline':
      default:
        out.push(escapeHtml(tok.content));
        break;
    }
  }
  return out.join('');
}

function renderInlineMarkdown(rawText, renderCtx) {
  return renderInlineTokens(parseInlineTokens(rawText), renderCtx);
}

function cloneStyle(style) {
  if (!style) return null;
  if (!style.bold && !style.italic && !style.strike && !style.code && !style.href) return null;
  return {
    bold: !!style.bold,
    italic: !!style.italic,
    strike: !!style.strike,
    code: !!style.code,
    href: style.href || ''
  };
}

function styleKeyOf(style) {
  if (!style) return '';
  return `${style.bold ? 'b' : ''}${style.italic ? 'i' : ''}${style.strike ? 's' : ''}${style.code ? 'c' : ''}${style.href ? `|a:${style.href}` : ''}`;
}

function parseInlineRuns(rawText) {
  const children = parseInlineTokens(rawText);
  const runs = [];
  const stack = [];

  function currentStyle() {
    return stack.length > 0 ? stack[stack.length - 1] : null;
  }

  function pushStyle(patch) {
    const base = currentStyle() || {};
    stack.push(cloneStyle(Object.assign({}, base, patch)));
  }

  for (let i = 0; i < children.length; i++) {
    const tok = children[i];
    switch (tok.type) {
      case 'strong_open':
        pushStyle({ bold: true });
        break;
      case 'strong_close':
        stack.pop();
        break;
      case 'em_open':
        pushStyle({ italic: true });
        break;
      case 'em_close':
        stack.pop();
        break;
      case 's_open':
        pushStyle({ strike: true });
        break;
      case 's_close':
        stack.pop();
        break;
      case 'link_open':
        pushStyle({ href: sanitizeUrl(tok.attrGet('href') || '') });
        break;
      case 'link_close':
        stack.pop();
        break;
      case 'code_inline':
        if (tok.content) {
          const base = currentStyle() || {};
          runs.push({ text: tok.content, style: cloneStyle(Object.assign({}, base, { code: true })) });
        }
        break;
      case 'softbreak':
      case 'hardbreak':
        runs.push({ text: ' ', style: cloneStyle(currentStyle()) });
        break;
      case 'image': {
        const alt = extractInlinePlainText(tok.children || []);
        if (alt) runs.push({ text: alt, style: cloneStyle(currentStyle()) });
        break;
      }
      case 'text':
      case 'html_inline':
      default:
        if (tok.content) {
          runs.push({ text: tok.content, style: cloneStyle(currentStyle()) });
        }
        break;
    }
  }
  return runs;
}

function tokensFromInlineRuns(runs) {
  const tokens = [];
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i];
    const words = DiffEngine.tokenizeWords(r.text);
    const styleKey = styleKeyOf(r.style);
    for (let w = 0; w < words.length; w++) {
      tokens.push({ word: words[w], style: r.style, styleKey });
    }
  }
  return tokens;
}

function wrapStyledText(escapedText, style) {
  if (!style) return escapedText;
  let out = escapedText;
  if (style.code) out = `<code>${out}</code>`;
  if (style.strike) out = `<del>${out}</del>`;
  if (style.italic) out = `<em>${out}</em>`;
  if (style.bold) out = `<strong>${out}</strong>`;
  if (style.href) out = `<a href="${style.href}" target="_blank" rel="noopener noreferrer">${out}</a>`;
  return out;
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

function sliceRawFromMap(bodyLines, map) {
  if (!Array.isArray(map) || map.length < 2) return '';
  const start = Math.max(0, map[0]);
  let end = Math.min(bodyLines.length, map[1]);
  while (end > start && !bodyLines[end - 1].trim()) {
    end--;
  }
  return bodyLines.slice(start, end).join('\n');
}

function findMatchingClose(tokens, openIdx, openType, closeType) {
  let depth = 1;
  for (let i = openIdx + 1; i < tokens.length; i++) {
    if (tokens[i].type === openType) depth++;
    else if (tokens[i].type === closeType) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return tokens.length - 1;
}

function parseTableFromTokens(tokens, openIdx, closeIdx) {
  // Note: markdown-it's escapedSplit only checks if the immediately preceding char is '\',
  // stripping one backslash before '|': '\|' -> '|', '\\|' -> '\|' (single cell, renders '|'),
  // and '\\\|' -> '\\|' (single cell, renders '\|'), matching markdown-it-py 4.2.0.
  const header = [];
  const rows = [];
  let inHead = false;
  let currentRow = null;
  let currentCell = null;

  for (let i = openIdx + 1; i < closeIdx; i++) {
    const tok = tokens[i];
    if (tok.type === 'thead_open') inHead = true;
    else if (tok.type === 'thead_close') inHead = false;
    else if (tok.type === 'tr_open') currentRow = [];
    else if (tok.type === 'tr_close') {
      if (currentRow) {
        if (inHead && header.length === 0) header.push(...currentRow);
        else rows.push(currentRow);
      }
      currentRow = null;
    } else if (tok.type === 'th_open' || tok.type === 'td_open') {
      currentCell = '';
    } else if (tok.type === 'th_close' || tok.type === 'td_close') {
      if (currentRow) currentRow.push(currentCell);
      currentCell = null;
    } else if (tok.type === 'inline' && currentCell !== null) {
      currentCell = tok.content;
    }
  }

  return { header, rows };
}

function collectTextFromTokens(tokens, startIdx, endIdx) {
  const parts = [];
  for (let i = startIdx; i < endIdx; i++) {
    const tok = tokens[i];
    if (tok.type === 'inline' && tok.content) {
      parts.push(tok.content);
    } else if ((tok.type === 'fence' || tok.type === 'code_block') && tok.content) {
      parts.push(tok.content.endsWith('\n') ? tok.content.slice(0, -1) : tok.content);
    }
  }
  return parts.join('\n').trim();
}

function parseBlockquoteFromTokens(tokens, openIdx, closeIdx, raw, startLine, endLine) {
  const firstInner = tokens[openIdx + 1];
  const secondInner = tokens[openIdx + 2];

  // Detect corporate alerts strictly on parsed blockquote AST tokens (not via pre-parse regex),
  // so markers inside fenced code blocks or nested non-paragraph nodes are never misinterpreted.
  if (
    firstInner && firstInner.type === 'paragraph_open' &&
    secondInner && secondInner.type === 'inline'
  ) {
    const alertMatch = secondInner.content.match(
      /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]*\n|[ \t]+|$)([\s\S]*)$/i
    );
    if (alertMatch) {
      const alertKind = alertMatch[1].toLowerCase();
      const parts = [];
      if (alertMatch[2]) parts.push(alertMatch[2]);
      const restStart = openIdx + 4; // skip paragraph_open, inline, paragraph_close
      if (restStart < closeIdx) {
        const rest = collectTextFromTokens(tokens, restStart, closeIdx);
        if (rest) parts.push(rest);
      }
      return {
        type: 'alert',
        alertKind,
        text: parts.join('\n').trim(),
        raw,
        startLine,
        endLine
      };
    }
  }

  return {
    type: 'blockquote',
    text: collectTextFromTokens(tokens, openIdx + 1, closeIdx),
    raw,
    startLine,
    endLine
  };
}

function collectListItems(tokens, openIdx, closeIdx, depth, ordered, outItems, outMeta) {
  let i = openIdx + 1;
  while (i < closeIdx) {
    const tok = tokens[i];
    if (tok.type === 'list_item_open') {
      const itemClose = findMatchingClose(tokens, i, 'list_item_open', 'list_item_close');
      const textParts = [];
      const nestedLists = [];
      let j = i + 1;
      while (j < itemClose) {
        const inner = tokens[j];
        if (inner.type === 'bullet_list_open' || inner.type === 'ordered_list_open') {
          const closeType = inner.type === 'ordered_list_open' ? 'ordered_list_close' : 'bullet_list_close';
          const nClose = findMatchingClose(tokens, j, inner.type, closeType);
          nestedLists.push({ openIdx: j, closeIdx: nClose, ordered: inner.type === 'ordered_list_open' });
          j = nClose + 1;
          continue;
        }
        if (inner.type === 'inline' && inner.content) {
          textParts.push(inner.content.replace(/\n/g, ' '));
        } else if ((inner.type === 'fence' || inner.type === 'code_block') && inner.content) {
          const c = inner.content.endsWith('\n') ? inner.content.slice(0, -1) : inner.content;
          textParts.push(c);
        }
        j++;
      }
      const itemText = textParts.join(' ').trim();
      outItems.push(itemText);
      outMeta.push({ indent: depth * 2, ordered, text: itemText });
      for (let nl = 0; nl < nestedLists.length; nl++) {
        const sub = nestedLists[nl];
        collectListItems(tokens, sub.openIdx, sub.closeIdx, depth + 1, sub.ordered, outItems, outMeta);
      }
      i = itemClose + 1;
      continue;
    }
    i++;
  }
}

function parseMarkdownBlocks(md) {
  const norm = DiffEngine.normalizeLineEndings(md);
  if (!norm.trim()) return [];
  const lines = norm.split('\n');
  const blocks = [];
  let lineOffset = 0;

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
      lineOffset = fmEnd + 1;
    }
  }

  const bodyLines = lines.slice(lineOffset);
  const body = bodyLines.join('\n');
  if (!body.trim()) return blocks;

  const tokens = parseMarkdownTokens(body);
  let i = 0;

  while (i < tokens.length) {
    const tok = tokens[i];
    const { startLine, endLine } = normalizeTokenMap(tok.map, lineOffset);
    const raw = sliceRawFromMap(bodyLines, tok.map);

    if (tok.type === 'heading_open') {
      const closeIdx = findMatchingClose(tokens, i, 'heading_open', 'heading_close');
      const inlineTok = tokens[i + 1];
      const level = Number(String(tok.tag || 'h1').slice(1)) || 1;
      blocks.push({
        type: 'heading',
        level: Math.min(6, Math.max(1, level)),
        text: inlineTok && inlineTok.type === 'inline' ? inlineTok.content : '',
        raw,
        startLine,
        endLine
      });
      i = closeIdx + 1;
      continue;
    }

    if (tok.type === 'paragraph_open') {
      const closeIdx = findMatchingClose(tokens, i, 'paragraph_open', 'paragraph_close');
      const inlineTok = tokens[i + 1];
      blocks.push({
        type: 'paragraph',
        text: inlineTok && inlineTok.type === 'inline' ? inlineTok.content : '',
        raw,
        startLine,
        endLine
      });
      i = closeIdx + 1;
      continue;
    }

    if (tok.type === 'fence' || tok.type === 'code_block') {
      const info = tok.type === 'fence' ? String(tok.info || '').trim() : '';
      const content = String(tok.content || '');
      const code = content.endsWith('\n') ? content.slice(0, -1) : content;
      blocks.push({
        type: 'code',
        lang: info,
        info,
        code,
        raw: raw || code,
        startLine,
        endLine
      });
      i++;
      continue;
    }

    if (tok.type === 'hr') {
      blocks.push({
        type: 'hr',
        raw: raw || tok.markup || '---',
        startLine,
        endLine
      });
      i++;
      continue;
    }

    if (tok.type === 'table_open') {
      const closeIdx = findMatchingClose(tokens, i, 'table_open', 'table_close');
      const { header, rows } = parseTableFromTokens(tokens, i, closeIdx);
      blocks.push({
        type: 'table',
        header,
        rows,
        raw,
        startLine,
        endLine
      });
      i = closeIdx + 1;
      continue;
    }

    if (tok.type === 'blockquote_open') {
      const closeIdx = findMatchingClose(tokens, i, 'blockquote_open', 'blockquote_close');
      blocks.push(parseBlockquoteFromTokens(tokens, i, closeIdx, raw, startLine, endLine));
      i = closeIdx + 1;
      continue;
    }

    if (tok.type === 'bullet_list_open' || tok.type === 'ordered_list_open') {
      const ordered = tok.type === 'ordered_list_open';
      const closeType = ordered ? 'ordered_list_close' : 'bullet_list_close';
      const closeIdx = findMatchingClose(tokens, i, tok.type, closeType);
      const items = [];
      const itemMeta = [];
      collectListItems(tokens, i, closeIdx, 0, ordered, items, itemMeta);
      blocks.push({
        type: 'list',
        ordered,
        items,
        itemMeta,
        raw,
        startLine,
        endLine
      });
      i = closeIdx + 1;
      continue;
    }

    if (tok.type === 'html_block') {
      const content = String(tok.content || '').replace(/\n$/, '');
      blocks.push({
        type: 'paragraph',
        text: content,
        raw: raw || content,
        startLine,
        endLine
      });
      i++;
      continue;
    }

    i++;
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
