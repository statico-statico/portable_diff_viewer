  /* ========================================================================
   * 2. MARKDOWN VISUAL DIFF ENGINE (Safe Parser + Semantic Block & Table Diff)
   * ======================================================================== */
  var MarkdownVisualDiff = (function () {
    function escapeHtml(str) {
      return String(str == null ? '' : str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function sanitizeUrl(url) {
      var cleaned = String(url == null ? '' : url).replace(/[\u0000-\u001f\u007f]+/g, '').trim();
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
      var schemePart = cleaned.split(/[/?#]/)[0];
      if (schemePart.indexOf(':') === -1) {
        return escapeHtml(cleaned);
      }
      return '#';
    }

    function unescapeHtml(str) {
      return String(str == null ? '' : str)
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, '\'')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&');
    }

    function resolveRelativeAssetPath(docPath, rawSrc) {
      var clean = String(rawSrc || '').trim().split('#')[0].split('?')[0].replace(/\\/g, '/');
      try { clean = decodeURIComponent(clean); } catch (e) {}
      if (!clean) return '';
      if (clean.charAt(0) === '/') {
        return clean.replace(/^\/+/, '');
      }
      var docDir = '';
      var dNorm = String(docPath || '').replace(/\\/g, '/');
      var lastSlash = dNorm.lastIndexOf('/');
      if (lastSlash !== -1) docDir = dNorm.slice(0, lastSlash);
      var combined = docDir ? (docDir + '/' + clean) : clean;
      var parts = combined.split('/');
      var stack = [];
      for (var i = 0; i < parts.length; i++) {
        var seg = parts[i];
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
      var trimmed = String(rawSrc == null ? '' : rawSrc).replace(/[\u0000-\u001f\u007f]+/g, '').trim();
      if (!trimmed) return { found: false, src: null, resolvedPath: '', isExternal: false };
      var lower = trimmed.toLowerCase();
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

      var ctx = renderCtx || {};
      var resolved = resolveRelativeAssetPath(ctx.docPath || '', trimmed);
      var noParent = resolved.replace(/^(\.\.\/)+/, '');
      var beforeA = ctx.beforeAssets || {};
      var afterA = ctx.afterAssets || {};
      var sharedA = ctx.sharedAssets || {};

      var candidates = ctx.side === 'before'
        ? [beforeA[resolved], beforeA[noParent], sharedA[resolved], sharedA[noParent], afterA[resolved], afterA[noParent]]
        : [afterA[resolved], afterA[noParent], sharedA[resolved], sharedA[noParent], beforeA[resolved], beforeA[noParent]];

      for (var c = 0; c < candidates.length; c++) {
        if (candidates[c]) {
          return { found: true, src: candidates[c], resolvedPath: resolved, isExternal: false };
        }
      }
      return { found: false, src: null, resolvedPath: resolved || trimmed, isExternal: false };
    }

    function buildImageTagHtml(rawUrl, rawAlt, rawTitle, rawWidth, rawHeight, renderCtx) {
      var resolved = resolveImageSrc(rawUrl, renderCtx);
      if (!resolved.found) {
        var label = resolved.resolvedPath || rawUrl;
        return '<span class="md-img-missing" title="Imagen no disponible en los archivos cargados">🖼️ Imagen no encontrada: <code>' +
          escapeHtml(label) + '</code></span>';
      }
      var attrs = 'class="md-inline-img" src="' + escapeHtml(resolved.src) + '" alt="' + escapeHtml(rawAlt || '') + '" loading="lazy"';
      if (rawTitle) attrs += ' title="' + escapeHtml(rawTitle) + '"';
      if (resolved.resolvedPath) attrs += ' data-img-path="' + escapeHtml(resolved.resolvedPath) + '"';
      if (rawWidth && /^\d{1,4}$/.test(String(rawWidth))) attrs += ' width="' + rawWidth + '"';
      if (rawHeight && /^\d{1,4}$/.test(String(rawHeight))) attrs += ' height="' + rawHeight + '"';
      return '<span class="md-img-wrap"><img ' + attrs + '></span>';
    }

    function containsImageSyntax(rawText) {
      var s = String(rawText || '');
      return /!\[[^\]]*\]\([^)]+\)/.test(s) || /<img\s+[^>]*src\s*=/i.test(s);
    }

    function extractImageSrcs(rawText) {
      var s = String(rawText || '');
      var out = [];
      var mdRe = /!\[[^\]]*\]\(([^)]+)\)/g;
      var m;
      while ((m = mdRe.exec(s)) !== null) {
        var inner = m[1].trim();
        var mm = inner.match(/^<([^>]+)>(?:\s+["'].*["'])?$/) || inner.match(/^(\S+)(?:\s+["'].*["'])?$/);
        if (mm && mm[1]) out.push(mm[1]);
      }
      var htmlRe = /<img\s+([^>]+)>/gi;
      while ((m = htmlRe.exec(s)) !== null) {
        var sm = m[1].match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i);
        if (sm) out.push(sm[1] || sm[2] || sm[3] || '');
      }
      return out;
    }

    function hasChangedImageAsset(rawText, renderCtx) {
      if (!renderCtx || !renderCtx.beforeAssets || !renderCtx.afterAssets) return false;
      var srcs = extractImageSrcs(rawText);
      for (var i = 0; i < srcs.length; i++) {
        var resolved = resolveRelativeAssetPath(renderCtx.docPath || '', srcs[i]);
        if (!resolved) continue;
        var bVal = renderCtx.beforeAssets[resolved];
        var aVal = renderCtx.afterAssets[resolved];
        if ((bVal || aVal) && bVal !== aVal) return true;
      }
      return false;
    }

    function renderInlineMarkdown(rawText, renderCtx) {
      var escaped = escapeHtml(rawText);
      // Extract inline code first so markdown inside backticks isn't formatted
      var codeSlots = [];
      escaped = escaped.replace(/`([^`]+)`/g, function (_, code) {
        var token = '\u0001CODE' + codeSlots.length + '\u0002';
        codeSlots.push('<code>' + code + '</code>');
        return token;
      });
      // Images ![alt](url "title") and escaped <img ...> tags stored in slots before bold/italic/links
      var imgSlots = [];
      escaped = escaped.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, function (_, rawAlt, rawInner) {
        var inner = unescapeHtml(rawInner).trim();
        var m = inner.match(/^<([^>]+)>(?:\s+(?:"(.*)"|'(.*)'))?$/) ||
                inner.match(/^([^\s]+)(?:\s+(?:"(.*)"|'(.*)'))?$/);
        if (!m) return '![' + rawAlt + '](' + rawInner + ')';
        var url = m[1] || '';
        var title = m[2] != null ? m[2] : (m[3] || '');
        var token = '\u0001IMG' + imgSlots.length + '\u0002';
        imgSlots.push(buildImageTagHtml(url, unescapeHtml(rawAlt), title, '', '', renderCtx));
        return token;
      });
      escaped = escaped.replace(/&lt;img\s+((?:(?!&gt;).)+?)\/?&gt;/gi, function (fullMatch, attrEsc) {
        var attrRaw = unescapeHtml(attrEsc);
        function getAttr(name) {
          var re = new RegExp('\\b' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s"\'>]+))', 'i');
          var am = attrRaw.match(re);
          return am ? (am[1] != null ? am[1] : (am[2] != null ? am[2] : (am[3] || ''))) : '';
        }
        var srcVal = getAttr('src');
        if (!srcVal) return fullMatch;
        var token = '\u0001IMG' + imgSlots.length + '\u0002';
        imgSlots.push(buildImageTagHtml(srcVal, getAttr('alt'), getAttr('title'), getAttr('width'), getAttr('height'), renderCtx));
        return token;
      });
      // Links [text](url) stored in slots so URLs containing _ or * aren't altered by emphasis regex
      var linkSlots = [];
      escaped = escaped.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (_, label, url) {
        var safeHref = sanitizeUrl(unescapeHtml(url));
        var token = '\u0001LNK' + linkSlots.length + '\u0002';
        linkSlots.push('<a href="' + safeHref + '" target="_blank" rel="noopener noreferrer">' + label + '</a>');
        return token;
      });
      // Bold, italic, strikethrough
      escaped = escaped.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      escaped = escaped.replace(/~~([^~]+)~~/g, '<del>$1</del>');
      escaped = escaped.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>');

      // Restore link, image and code slots
      escaped = escaped.replace(/\u0001LNK(\d+)\u0002/g, function (_, idx) {
        return linkSlots[Number(idx)] || '';
      });
      escaped = escaped.replace(/\u0001IMG(\d+)\u0002/g, function (_, idx) {
        return imgSlots[Number(idx)] || '';
      });
      escaped = escaped.replace(/\u0001CODE(\d+)\u0002/g, function (_, idx) {
        return codeSlots[Number(idx)] || '';
      });
      return escaped;
    }

    function renderInlineWordDiff(oldRaw, newRaw) {
      var wd = DiffEngine.wordDiff(oldRaw, newRaw);
      // Merge parts sequentially using Myers over tokens
      var a = DiffEngine.tokenizeWords(oldRaw);
      var b = DiffEngine.tokenizeWords(newRaw);
      var edits = DiffEngine._myersRaw(a, b, function (x, y) { return x === y; });
      var out = [];
      var delBuf = '';
      var insBuf = '';

      function flushPending() {
        if (delBuf) {
          out.push('<del class="md-del">' + escapeHtml(delBuf) + '</del>');
          delBuf = '';
        }
        if (insBuf) {
          out.push('<ins class="md-ins">' + escapeHtml(insBuf) + '</ins>');
          insBuf = '';
        }
      }

      for (var i = 0; i < edits.length; i++) {
        var ed = edits[i];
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
      // Preserve simple bold/code cue cleanly without breaking tags by keeping HTML escaped and safe
      return { html: out.join(''), similarity: wd.similarity };
    }

    function isTableSeparator(line) {
      return /^\s*\|?(\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/.test(line);
    }

    function parseTableRow(line) {
      var trimmed = line.trim();
      if (trimmed.charAt(0) === '|') trimmed = trimmed.slice(1);
      if (trimmed.charAt(trimmed.length - 1) === '|') trimmed = trimmed.slice(0, -1);
      return trimmed.split('|').map(function (c) { return c.trim(); });
    }

    function parseMarkdownBlocks(md) {
      var norm = DiffEngine.normalizeLineEndings(md);
      if (!norm.trim()) return [];
      var lines = norm.split('\n');
      var blocks = [];
      var i = 0;

      while (i < lines.length) {
        var line = lines[i];
        if (!line.trim()) {
          i++;
          continue;
        }
        var startLine = i + 1;

        // Fenced code block
        var fenceMatch = line.match(/^\s*```(.*)$/);
        if (fenceMatch) {
          var lang = fenceMatch[1].trim();
          var codeLines = [];
          i++;
          while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
            codeLines.push(lines[i]);
            i++;
          }
          if (i < lines.length) i++;
          blocks.push({
            type: 'code',
            lang: lang,
            code: codeLines.join('\n'),
            raw: '```' + lang + '\n' + codeLines.join('\n') + '\n```',
            startLine: startLine,
            endLine: i
          });
          continue;
        }

        // Heading
        var headMatch = line.match(/^(#{1,6})\s+(.*)$/);
        if (headMatch) {
          i++;
          blocks.push({
            type: 'heading',
            level: headMatch[1].length,
            text: headMatch[2],
            raw: line,
            startLine: startLine,
            endLine: i
          });
          continue;
        }

        // Horizontal rule
        if (/^\s*([-*_])\s*\1\s*\1[\s\1]*$/.test(line)) {
          i++;
          blocks.push({ type: 'hr', raw: line, startLine: startLine, endLine: i });
          continue;
        }

        // GFM Table
        if (line.indexOf('|') !== -1 && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
          var header = parseTableRow(line);
          var rawTableLines = [line, lines[i + 1]];
          i += 2;
          var bodyRows = [];
          while (i < lines.length && lines[i].trim() && lines[i].indexOf('|') !== -1) {
            bodyRows.push(parseTableRow(lines[i]));
            rawTableLines.push(lines[i]);
            i++;
          }
          blocks.push({
            type: 'table',
            header: header,
            rows: bodyRows,
            raw: rawTableLines.join('\n'),
            startLine: startLine,
            endLine: i
          });
          continue;
        }

        // Blockquote
        if (/^\s*>/.test(line)) {
          var qLines = [];
          var qRaw = [];
          while (i < lines.length && /^\s*>/.test(lines[i])) {
            qRaw.push(lines[i]);
            qLines.push(lines[i].replace(/^\s*>\s?/, ''));
            i++;
          }
          blocks.push({
            type: 'blockquote',
            text: qLines.join(' '),
            raw: qRaw.join('\n'),
            startLine: startLine,
            endLine: i
          });
          continue;
        }

        // List (ordered or unordered)
        var listMatch = line.match(/^\s*([-*+]|\d+\.)\s+(.*)$/);
        if (listMatch) {
          var ordered = /^\d+\./.test(listMatch[1]);
          var items = [];
          var listRaw = [];
          while (i < lines.length) {
            var lm = lines[i].match(/^\s*([-*+]|\d+\.)\s+(.*)$/);
            if (!lm) break;
            listRaw.push(lines[i]);
            items.push(lm[2]);
            i++;
          }
          blocks.push({
            type: 'list',
            ordered: ordered,
            items: items,
            raw: listRaw.join('\n'),
            startLine: startLine,
            endLine: i
          });
          continue;
        }

        // Paragraph
        var pLines = [];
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
          startLine: startLine,
          endLine: i
        });
      }

      return blocks;
    }

    function renderCheckboxOrInline(itemText, renderCtx) {
      var cb = itemText.match(/^\[(x|X| )\]\s+(.*)$/);
      if (cb) {
        var checked = cb[1].toLowerCase() === 'x';
        return '<input type="checkbox" disabled ' + (checked ? 'checked' : '') + '> ' + renderInlineMarkdown(cb[2], renderCtx);
      }
      return renderInlineMarkdown(itemText, renderCtx);
    }

    function renderSingleBlock(block, extraClass, renderCtx) {
      var cls = extraClass ? ' class="' + extraClass + '"' : '';
      if (block.type === 'heading') {
        var lvl = Math.min(6, Math.max(1, block.level));
        return '<h' + lvl + cls + '>' + renderInlineMarkdown(block.text, renderCtx) + '</h' + lvl + '>';
      }
      if (block.type === 'paragraph') {
        return '<p' + cls + '>' + renderInlineMarkdown(block.text, renderCtx) + '</p>';
      }
      if (block.type === 'blockquote') {
        return '<blockquote' + cls + '>' + renderInlineMarkdown(block.text, renderCtx) + '</blockquote>';
      }
      if (block.type === 'hr') {
        return '<hr>';
      }
      if (block.type === 'code') {
        return '<pre><code' + cls + '>' + escapeHtml(block.code) + '</code></pre>';
      }
      if (block.type === 'list') {
        var tag = block.ordered ? 'ol' : 'ul';
        var lis = block.items.map(function (it) {
          return '<li>' + renderCheckboxOrInline(it, renderCtx) + '</li>';
        }).join('');
        return '<' + tag + cls + '>' + lis + '</' + tag + '>';
      }
      if (block.type === 'table') {
        var ths = block.header.map(function (h) { return '<th>' + renderInlineMarkdown(h, renderCtx) + '</th>'; }).join('');
        var trs = block.rows.map(function (r) {
          return '<tr>' + r.map(function (c) { return '<td>' + renderInlineMarkdown(c, renderCtx) + '</td>'; }).join('') + '</tr>';
        }).join('');
        return '<table class="md-table"><thead><tr>' + ths + '</tr></thead><tbody>' + trs + '</tbody></table>';
      }
      return '<p>' + escapeHtml(block.raw) + '</p>';
    }

    function diffTables(oldTable, newTable, renderCtx) {
      var ctxBefore = Object.assign({}, renderCtx || {}, { side: 'before' });
      var ctxAfter = Object.assign({}, renderCtx || {}, { side: 'after' });
      var maxCols = Math.max(oldTable.header.length, newTable.header.length);
      var ths = [];
      for (var c = 0; c < maxCols; c++) {
        var oh = oldTable.header[c] || '';
        var nh = newTable.header[c] || '';
        if (oh === nh) {
          ths.push('<th>' + renderInlineMarkdown(nh, ctxAfter) + '</th>');
        } else {
          ths.push('<th class="tbl-cell-mod">' + renderInlineWordDiff(oh, nh).html + '</th>');
        }
      }

      var oldRowKeys = oldTable.rows.map(function (r) { return r.join(' || '); });
      var newRowKeys = newTable.rows.map(function (r) { return r.join(' || '); });
      var rowEdits = DiffEngine._myersRaw(oldRowKeys, newRowKeys, function (a, b) { return a === b; });

      var trs = [];
      var idx = 0;
      while (idx < rowEdits.length) {
        var ed = rowEdits[idx];
        if (ed.type === 'equal') {
          var row = newTable.rows[ed.bIndex];
          trs.push('<tr>' + row.map(function (cell) { return '<td>' + renderInlineMarkdown(cell, ctxAfter) + '</td>'; }).join('') + '</tr>');
          idx++;
        } else if (ed.type === 'delete') {
          var dels = [];
          var inss = [];
          while (idx < rowEdits.length && rowEdits[idx].type === 'delete') { dels.push(oldTable.rows[rowEdits[idx].aIndex]); idx++; }
          while (idx < rowEdits.length && rowEdits[idx].type === 'insert') { inss.push(newTable.rows[rowEdits[idx].bIndex]); idx++; }

          // Match deleted/inserted rows by first column or similarity
          var usedIns = new Set();
          for (var d = 0; d < dels.length; d++) {
            var dRow = dels[d];
            var bestJ = -1;
            var bestScore = 0;
            for (var j = 0; j < inss.length; j++) {
              if (usedIns.has(j)) continue;
              var iRow = inss[j];
              var score = 0;
              if (dRow[0] && iRow[0] && dRow[0] === iRow[0]) score += 0.6;
              var wd = DiffEngine.wordDiff(dRow.join(' '), iRow.join(' '));
              score += wd.similarity * 0.4;
              if (score > bestScore && score >= 0.35) {
                bestScore = score;
                bestJ = j;
              }
            }
            if (bestJ !== -1) {
              usedIns.add(bestJ);
              var mRow = inss[bestJ];
              var cols = Math.max(dRow.length, mRow.length, maxCols);
              var cells = [];
              for (var k = 0; k < cols; k++) {
                var oc = dRow[k] || '';
                var nc = mRow[k] || '';
                if (oc === nc) {
                  cells.push('<td>' + renderInlineMarkdown(nc, ctxAfter) + '</td>');
                } else {
                  cells.push('<td class="tbl-cell-mod">' + renderInlineWordDiff(oc, nc).html + '</td>');
                }
              }
              trs.push('<tr>' + cells.join('') + '</tr>');
            } else {
              trs.push('<tr class="tbl-row-del">' + dRow.map(function (cell) { return '<td>' + renderInlineMarkdown(cell, ctxBefore) + '</td>'; }).join('') + '</tr>');
            }
          }
          for (var j2 = 0; j2 < inss.length; j2++) {
            if (!usedIns.has(j2)) {
              trs.push('<tr class="tbl-row-add">' + inss[j2].map(function (cell) { return '<td>' + renderInlineMarkdown(cell, ctxAfter) + '</td>'; }).join('') + '</tr>');
            }
          }
        } else {
          var aRow = newTable.rows[ed.bIndex];
          trs.push('<tr class="tbl-row-add">' + aRow.map(function (cell) { return '<td>' + renderInlineMarkdown(cell, ctxAfter) + '</td>'; }).join('') + '</tr>');
          idx++;
        }
      }

      return '<table class="md-table"><thead><tr>' + ths.join('') + '</tr></thead><tbody>' + trs.join('') + '</tbody></table>';
    }

    function diffLists(oldList, newList, renderCtx) {
      var ctxBefore = Object.assign({}, renderCtx || {}, { side: 'before' });
      var ctxAfter = Object.assign({}, renderCtx || {}, { side: 'after' });
      var tag = newList.ordered ? 'ol' : 'ul';
      var edits = DiffEngine._myersRaw(oldList.items, newList.items, function (a, b) { return a === b; });
      var lis = [];
      var idx = 0;
      while (idx < edits.length) {
        var ed = edits[idx];
        if (ed.type === 'equal') {
          lis.push('<li>' + renderCheckboxOrInline(newList.items[ed.bIndex], ctxAfter) + '</li>');
          idx++;
        } else if (ed.type === 'delete') {
          var dels = [];
          var inss = [];
          while (idx < edits.length && edits[idx].type === 'delete') { dels.push(oldList.items[edits[idx].aIndex]); idx++; }
          while (idx < edits.length && edits[idx].type === 'insert') { inss.push(newList.items[edits[idx].bIndex]); idx++; }
          var pairs = Math.min(dels.length, inss.length);
          for (var p = 0; p < pairs; p++) {
            var wd = renderInlineWordDiff(dels[p], inss[p]);
            if (wd.similarity >= 0.3) {
              lis.push('<li>' + wd.html + '</li>');
            } else {
              lis.push('<li><del class="md-del">' + renderCheckboxOrInline(dels[p], ctxBefore) + '</del></li>');
              lis.push('<li><ins class="md-ins">' + renderCheckboxOrInline(inss[p], ctxAfter) + '</ins></li>');
            }
          }
          for (var p2 = pairs; p2 < dels.length; p2++) {
            lis.push('<li><del class="md-del">' + renderCheckboxOrInline(dels[p2], ctxBefore) + '</del></li>');
          }
          for (var p3 = pairs; p3 < inss.length; p3++) {
            lis.push('<li><ins class="md-ins">' + renderCheckboxOrInline(inss[p3], ctxAfter) + '</ins></li>');
          }
        } else {
          lis.push('<li><ins class="md-ins">' + renderCheckboxOrInline(newList.items[ed.bIndex], ctxAfter) + '</ins></li>');
          idx++;
        }
      }
      return '<' + tag + '>' + lis.join('') + '</' + tag + '>';
    }

    function renderImageDiffGrid(oldBlk, newBlk, renderCtx) {
      var ctxBefore = Object.assign({}, renderCtx || {}, { side: 'before' });
      var ctxAfter = Object.assign({}, renderCtx || {}, { side: 'after' });
      return '<div class="md-img-diff-grid">' +
        '<div class="md-img-diff-col is-before"><div class="md-img-diff-label">Antes</div>' + renderSingleBlock(oldBlk, '', ctxBefore) + '</div>' +
        '<div class="md-img-diff-col is-after"><div class="md-img-diff-label">Después</div>' + renderSingleBlock(newBlk, '', ctxAfter) + '</div>' +
      '</div>';
    }

    function renderModifiedBlockPair(oldBlk, newBlk, renderCtx) {
      if ((containsImageSyntax(oldBlk.raw) || containsImageSyntax(newBlk.raw)) &&
          (oldBlk.type === 'paragraph' || oldBlk.type === 'blockquote') &&
          (newBlk.type === 'paragraph' || newBlk.type === 'blockquote')) {
        return renderImageDiffGrid(oldBlk, newBlk, renderCtx);
      }
      if (oldBlk.type === 'heading' && newBlk.type === 'heading') {
        var lvl = Math.min(6, Math.max(1, newBlk.level));
        return '<h' + lvl + '>' + renderInlineWordDiff(oldBlk.text, newBlk.text).html + '</h' + lvl + '>';
      }
      if (oldBlk.type === 'paragraph' && newBlk.type === 'paragraph') {
        return '<p>' + renderInlineWordDiff(oldBlk.text, newBlk.text).html + '</p>';
      }
      if (oldBlk.type === 'blockquote' && newBlk.type === 'blockquote') {
        return '<blockquote>' + renderInlineWordDiff(oldBlk.text, newBlk.text).html + '</blockquote>';
      }
      if (oldBlk.type === 'table' && newBlk.type === 'table') {
        return diffTables(oldBlk, newBlk, renderCtx);
      }
      if (oldBlk.type === 'list' && newBlk.type === 'list') {
        return diffLists(oldBlk, newBlk, renderCtx);
      }
      if (oldBlk.type === 'code' && newBlk.type === 'code') {
        return '<pre><code>' + renderInlineWordDiff(oldBlk.code, newBlk.code).html + '</code></pre>';
      }
      var ctxBefore = Object.assign({}, renderCtx || {}, { side: 'before' });
      var ctxAfter = Object.assign({}, renderCtx || {}, { side: 'after' });
      return '<div class="md-deleted-text">' + renderSingleBlock(oldBlk, '', ctxBefore) + '</div><div>' + renderSingleBlock(newBlk, '', ctxAfter) + '</div>';
    }

    function makeExcerpt(block) {
      var firstLine = String(block.raw || '').split('\n')[0] || '';
      return firstLine.slice(0, 160);
    }

    function diffMarkdownBlocks(oldMd, newMd, renderCtx) {
      var oldBlocks = parseMarkdownBlocks(oldMd);
      var newBlocks = parseMarkdownBlocks(newMd);
      var ctxBefore = Object.assign({}, renderCtx || {}, { side: 'before' });
      var ctxAfter = Object.assign({}, renderCtx || {}, { side: 'after' });
      var oldKeys = oldBlocks.map(function (b) { return b.type + ':' + b.raw; });
      var newKeys = newBlocks.map(function (b) { return b.type + ':' + b.raw; });
      var edits = DiffEngine._myersRaw(oldKeys, newKeys, function (a, b) { return a === b; });

      var out = [];
      var blkIndex = 0;
      var i = 0;

      while (i < edits.length) {
        var ed = edits[i];
        if (ed.type === 'equal') {
          var obEq = oldBlocks[ed.aIndex];
          var nb = newBlocks[ed.bIndex];
          var assetChanged = hasChangedImageAsset(nb.raw, renderCtx);
          out.push({
            blockIndex: blkIndex++,
            status: assetChanged ? 'modified' : 'equal',
            type: nb.type,
            side: 'after',
            startLine: nb.startLine,
            endLine: nb.endLine,
            excerpt: makeExcerpt(nb),
            html: assetChanged ? renderImageDiffGrid(obEq, nb, renderCtx) : renderSingleBlock(nb, '', ctxAfter)
          });
          i++;
        } else if (ed.type === 'delete') {
          var dels = [];
          var inss = [];
          while (i < edits.length && edits[i].type === 'delete') { dels.push(oldBlocks[edits[i].aIndex]); i++; }
          while (i < edits.length && edits[i].type === 'insert') { inss.push(newBlocks[edits[i].bIndex]); i++; }

          // Order-preserving monotonic DP matching for blocks of same type
          var nD = dels.length;
          var nI = inss.length;
          var simMatrix = [];
          var singleTablePair = (
            dels.filter(function (b) { return b.type === 'table'; }).length === 1 &&
            inss.filter(function (b) { return b.type === 'table'; }).length === 1
          );
          for (var dIdx = 0; dIdx < nD; dIdx++) {
            simMatrix[dIdx] = [];
            for (var jIdx = 0; jIdx < nI; jIdx++) {
              var sVal = -1;
              if (dels[dIdx].type === inss[jIdx].type) {
                var sim = DiffEngine.wordDiff(dels[dIdx].raw, inss[jIdx].raw).similarity;
                if (sim >= 0.35 || (dels[dIdx].type === 'table' && singleTablePair)) {
                  sVal = Math.max(sim, 0.35);
                }
              }
              simMatrix[dIdx][jIdx] = sVal;
            }
          }

          var dp = [];
          for (var r = 0; r <= nD; r++) {
            dp[r] = new Float64Array(nI + 1);
          }
          for (var r2 = nD - 1; r2 >= 0; r2--) {
            for (var c2 = nI - 1; c2 >= 0; c2--) {
              var best = Math.max(dp[r2 + 1][c2], dp[r2][c2 + 1]);
              if (simMatrix[r2][c2] >= 0) {
                var cand = simMatrix[r2][c2] + 0.001 + dp[r2 + 1][c2 + 1];
                if (cand > best) best = cand;
              }
              dp[r2][c2] = best;
            }
          }

          var matchedPairs = [];
          var pr = 0;
          var pc = 0;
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

          var dc = 0;
          var jc = 0;
          for (var mp = 0; mp <= matchedPairs.length; mp++) {
            var dStop = mp < matchedPairs.length ? matchedPairs[mp][0] : nD;
            var jStop = mp < matchedPairs.length ? matchedPairs[mp][1] : nI;

            while (dc < dStop) {
              var ob = dels[dc++];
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
              var ab = inss[jc++];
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
              var mob = dels[dc++];
              var mnb = inss[jc++];
              out.push({
                blockIndex: blkIndex++,
                status: 'modified',
                type: mnb.type,
                side: 'after',
                startLine: mnb.startLine,
                endLine: mnb.endLine,
                oldStartLine: mob.startLine,
                excerpt: makeExcerpt(mnb),
                html: renderModifiedBlockPair(mob, mnb, renderCtx)
              });
            }
          }
        } else {
          var addBlk = newBlocks[ed.bIndex];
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
      var ctx = typeof contextBlocks === 'number' ? contextBlocks : 1;
      var changeIndices = [];
      for (var i = 0; i < blocks.length; i++) {
        if (blocks[i].status !== 'equal') changeIndices.push(i);
      }
      if (changeIndices.length === 0) {
        return blocks.length > 0 ? [{ type: 'collapsed', id: 'vhunk_0', count: blocks.length, blocks: blocks.slice() }] : [];
      }

      var keep = new Uint8Array(blocks.length);
      for (var c = 0; c < changeIndices.length; c++) {
        var idx = changeIndices[c];
        var from = Math.max(0, idx - ctx);
        var to = Math.min(blocks.length - 1, idx + ctx);
        for (var k = from; k <= to; k++) keep[k] = 1;
      }

      var items = [];
      var j = 0;
      var hunkCounter = 0;
      while (j < blocks.length) {
        if (keep[j]) {
          items.push({ type: 'block', block: blocks[j] });
          j++;
        } else {
          var collapsedBlocks = [];
          while (j < blocks.length && !keep[j]) {
            collapsedBlocks.push(blocks[j]);
            j++;
          }
          if (collapsedBlocks.length < 2) {
            for (var x = 0; x < collapsedBlocks.length; x++) {
              items.push({ type: 'block', block: collapsedBlocks[x] });
            }
          } else {
            items.push({
              type: 'collapsed',
              id: 'vhunk_' + (hunkCounter++),
              count: collapsedBlocks.length,
              blocks: collapsedBlocks
            });
          }
        }
      }
      return items;
    }

    return {
      escapeHtml: escapeHtml,
      sanitizeUrl: sanitizeUrl,
      resolveImageSrc: resolveImageSrc,
      renderInlineMarkdown: renderInlineMarkdown,
      renderInlineWordDiff: renderInlineWordDiff,
      parseMarkdownBlocks: parseMarkdownBlocks,
      diffTables: diffTables,
      diffMarkdownBlocks: diffMarkdownBlocks,
      buildVisualHunks: buildVisualHunks
    };
  })();

