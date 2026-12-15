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

    function parseInlineRuns(rawText) {
      var s = String(rawText == null ? '' : rawText);
      var runs = [];
      var re = /`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|~~([^~]+)~~|\*([^*]+)\*/g;
      var last = 0;
      var m;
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
      var tokens = [];
      for (var i = 0; i < runs.length; i++) {
        var r = runs[i];
        var words = DiffEngine.tokenizeWords(r.text);
        var styleKey = r.style
          ? (r.style.code ? 'c' : r.style.bold ? 'b' : r.style.italic ? 'i' : r.style.strike ? 's' : ('a:' + r.style.href))
          : '';
        for (var w = 0; w < words.length; w++) {
          tokens.push({ word: words[w], style: r.style, styleKey: styleKey });
        }
      }
      return tokens;
    }

    function wrapStyledText(escapedText, style) {
      if (!style) return escapedText;
      if (style.code) return '<code>' + escapedText + '</code>';
      if (style.bold) return '<strong>' + escapedText + '</strong>';
      if (style.italic) return '<em>' + escapedText + '</em>';
      if (style.strike) return '<del>' + escapedText + '</del>';
      if (style.href) return '<a href="' + style.href + '" target="_blank" rel="noopener noreferrer">' + escapedText + '</a>';
      return escapedText;
    }

    function renderStyledTokens(tokens) {
      if (!tokens || tokens.length === 0) return '';
      var out = [];
      var grpStyle = tokens[0].style;
      var grpKey = tokens[0].styleKey;
      var grpBuf = tokens[0].word;
      for (var i = 1; i < tokens.length; i++) {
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
      var wd = DiffEngine.wordDiff(oldRaw, newRaw);
      var a = tokensFromInlineRuns(parseInlineRuns(oldRaw));
      var b = tokensFromInlineRuns(parseInlineRuns(newRaw));
      var edits = DiffEngine._myersRaw(a, b, function (x, y) { return x.word === y.word; });
      var out = [];
      var eqBuf = [];
      var delBuf = [];
      var insBuf = [];

      function flushEqual() {
        if (eqBuf.length > 0) {
          out.push(renderStyledTokens(eqBuf));
          eqBuf = [];
        }
      }

      function flushPending() {
        if (delBuf.length > 0) {
          out.push('<del class="md-del">' + renderStyledTokens(delBuf) + '</del>');
          delBuf = [];
        }
        if (insBuf.length > 0) {
          out.push('<ins class="md-ins">' + renderStyledTokens(insBuf) + '</ins>');
          insBuf = [];
        }
      }

      for (var i = 0; i < edits.length; i++) {
        var ed = edits[i];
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
      var trimmed = line.trim();
      if (trimmed.charAt(0) === '|') trimmed = trimmed.slice(1);
      if (trimmed.charAt(trimmed.length - 1) === '|') trimmed = trimmed.slice(0, -1);
      return trimmed.split('|').map(function (c) { return c.trim(); });
    }

    var CALLOUT_META = {
      note:      { icon: '📘', label: 'Nota' },
      tip:       { icon: '💡', label: 'Consejo' },
      important: { icon: '❗', label: 'Importante' },
      warning:   { icon: '⚠️', label: 'Advertencia' },
      caution:   { icon: '🚨', label: 'Precaución' }
    };

    function parseFrontmatterFields(fmLines) {
      var fields = [];
      for (var i = 0; i < fmLines.length; i++) {
        var ln = fmLines[i];
        if (!ln.trim() || /^\s*#/.test(ln)) continue;
        var kv = ln.match(/^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/);
        if (kv) {
          fields.push({ key: kv[1], value: kv[2].trim() });
        } else if (fields.length > 0) {
          var prev = fields[fields.length - 1];
          prev.value = prev.value ? (prev.value + ' ' + ln.trim()) : ln.trim();
        }
      }
      return fields;
    }

    function parseMarkdownBlocks(md) {
      var norm = DiffEngine.normalizeLineEndings(md);
      if (!norm.trim()) return [];
      var lines = norm.split('\n');
      var blocks = [];
      var i = 0;

      // YAML Frontmatter (only at start of document)
      if (lines.length >= 3 && lines[0].trim() === '---') {
        var fmEnd = -1;
        var hasKv = false;
        var maxScan = Math.min(lines.length - 1, 100);
        for (var fi = 1; fi <= maxScan; fi++) {
          var tLine = lines[fi].trim();
          if (tLine === '---' || tLine === '...') {
            fmEnd = fi;
            break;
          }
          if (/^[A-Za-z0-9_.-]+\s*:/.test(lines[fi])) hasKv = true;
        }
        if (fmEnd > 1 && hasKv) {
          var fmBody = lines.slice(1, fmEnd);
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

        // Blockquote (supports GitHub Alerts / Callouts [!NOTE] etc.)
        if (/^\s*>/.test(line)) {
          var qLines = [];
          var qRaw = [];
          while (i < lines.length && /^\s*>/.test(lines[i])) {
            qRaw.push(lines[i]);
            qLines.push(lines[i].replace(/^\s*>\s?/, ''));
            i++;
          }
          var calloutType = null;
          if (qLines.length > 0) {
            var cm = qLines[0].match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i);
            if (cm) {
              calloutType = cm[1].toLowerCase();
              if (cm[2]) qLines[0] = cm[2];
              else qLines.shift();
            }
          }
          blocks.push({
            type: 'blockquote',
            calloutType: calloutType,
            text: qLines.join(' ').trim(),
            raw: qRaw.join('\n'),
            startLine: startLine,
            endLine: i
          });
          continue;
        }

        // List (ordered or unordered, supports nested indentation and multiline continuation)
        var listMatch = line.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
        if (listMatch) {
          var ordered = /^\d+\./.test(listMatch[2]);
          var items = [];
          var itemMeta = [];
          var listRaw = [];
          while (i < lines.length) {
            var curLn = lines[i];
            var lm = curLn.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
            if (lm) {
              var indent = lm[1].replace(/\t/g, '  ').length;
              var itemOrd = /^\d+\./.test(lm[2]);
              listRaw.push(curLn);
              items.push(lm[3]);
              itemMeta.push({ indent: indent, ordered: itemOrd, text: lm[3] });
              i++;
              continue;
            }
            // Indented continuation line of preceding list item
            if (
              curLn.trim() &&
              /^\s{2,}\S/.test(curLn) &&
              itemMeta.length > 0 &&
              !/^\s*```/.test(curLn) &&
              !/^\s*>/.test(curLn)
            ) {
              var cont = curLn.trim();
              listRaw.push(curLn);
              items[items.length - 1] += ' ' + cont;
              itemMeta[itemMeta.length - 1].text += ' ' + cont;
              i++;
              continue;
            }
            break;
          }
          blocks.push({
            type: 'list',
            ordered: ordered,
            items: items,
            itemMeta: itemMeta,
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

    function renderListNodes(itemObjs, startIdx, baseIndent, isOrdered, renderCtx, extraClass, renderItemHtmlFn) {
      var tag = isOrdered ? 'ol' : 'ul';
      var cls = extraClass ? ' class="' + extraClass + '"' : '';
      var html = '<' + tag + cls + '>';
      var i = startIdx;
      var openedLi = false;
      while (i < itemObjs.length) {
        var cur = itemObjs[i];
        if (cur.indent < baseIndent) break;
        if (cur.indent > baseIndent) {
          var sub = renderListNodes(itemObjs, i, cur.indent, cur.ordered, renderCtx, '', renderItemHtmlFn);
          if (!openedLi) { html += '<li>'; openedLi = true; }
          html += sub.html;
          i = sub.nextIdx;
          continue;
        }
        if (openedLi) { html += '</li>'; openedLi = false; }
        html += '<li>' + renderItemHtmlFn(cur, renderCtx);
        openedLi = true;
        i++;
      }
      if (openedLi) html += '</li>';
      html += '</' + tag + '>';
      return { html: html, nextIdx: i };
    }

    function renderFrontmatterHtml(fields) {
      var rows = (fields || []).map(function (f) {
        return '<tr><th>' + escapeHtml(f.key) + '</th><td>' + escapeHtml(f.value) + '</td></tr>';
      }).join('');
      return '<div class="md-frontmatter"><div class="md-frontmatter-title">YAML Frontmatter</div>' +
        '<table class="md-table md-frontmatter-table"><tbody>' + rows + '</tbody></table></div>';
    }

    function renderCalloutHtml(calloutType, bodyHtml, extraClass) {
      var meta = CALLOUT_META[calloutType] || CALLOUT_META.note;
      var cls = 'md-callout md-callout-' + calloutType + (extraClass ? ' ' + extraClass : '');
      return '<div class="' + cls + '"><div class="md-callout-title">' + meta.icon + ' ' + meta.label + '</div>' +
        '<div class="md-callout-body">' + (bodyHtml || '') + '</div></div>';
    }

    function renderCodeBlockHtml(lang, codeHtml, extraClass, isDiff) {
      var cls = extraClass ? ' class="' + extraClass + '"' : '';
      var preCls = isDiff ? ' class="md-code-diff"' : '';
      var inner = '<pre' + preCls + '><code' + cls + '>' + codeHtml + '</code></pre>';
      if (!lang) return inner;
      return '<div class="md-code-wrap"><div class="md-code-lang">' + escapeHtml(lang) + '</div>' + inner + '</div>';
    }

    function renderSingleBlock(block, extraClass, renderCtx) {
      var cls = extraClass ? ' class="' + extraClass + '"' : '';
      if (block.type === 'frontmatter') {
        return renderFrontmatterHtml(block.fields);
      }
      if (block.type === 'heading') {
        var lvl = Math.min(6, Math.max(1, block.level));
        return '<h' + lvl + cls + '>' + renderInlineMarkdown(block.text, renderCtx) + '</h' + lvl + '>';
      }
      if (block.type === 'paragraph') {
        return '<p' + cls + '>' + renderInlineMarkdown(block.text, renderCtx) + '</p>';
      }
      if (block.type === 'blockquote') {
        var body = renderInlineMarkdown(block.text, renderCtx);
        if (block.calloutType) {
          return renderCalloutHtml(block.calloutType, body, extraClass);
        }
        return '<blockquote' + cls + '>' + body + '</blockquote>';
      }
      if (block.type === 'hr') {
        return '<hr>';
      }
      if (block.type === 'code') {
        return renderCodeBlockHtml(block.lang, escapeHtml(block.code), extraClass, false);
      }
      if (block.type === 'list') {
        var metaList = (block.itemMeta && block.itemMeta.length === block.items.length)
          ? block.itemMeta
          : block.items.map(function (it) { return { indent: 0, ordered: block.ordered, text: it }; });
        if (metaList.length === 0) {
          var emptyTag = block.ordered ? 'ol' : 'ul';
          return '<' + emptyTag + cls + '></' + emptyTag + '>';
        }
        return renderListNodes(metaList, 0, metaList[0].indent, block.ordered, renderCtx, extraClass, function (item, ctx) {
          return renderCheckboxOrInline(item.text, ctx);
        }).html;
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
      var oldMeta = (oldList.itemMeta && oldList.itemMeta.length === oldList.items.length)
        ? oldList.itemMeta
        : oldList.items.map(function (it) { return { indent: 0, ordered: oldList.ordered, text: it }; });
      var newMeta = (newList.itemMeta && newList.itemMeta.length === newList.items.length)
        ? newList.itemMeta
        : newList.items.map(function (it) { return { indent: 0, ordered: newList.ordered, text: it }; });
      var edits = DiffEngine._myersRaw(oldList.items, newList.items, function (a, b) { return a === b; });
      var nodes = [];
      var idx = 0;
      while (idx < edits.length) {
        var ed = edits[idx];
        if (ed.type === 'equal') {
          var eqMeta = newMeta[ed.bIndex];
          nodes.push({
            indent: eqMeta.indent,
            ordered: eqMeta.ordered,
            html: renderCheckboxOrInline(newList.items[ed.bIndex], ctxAfter)
          });
          idx++;
        } else if (ed.type === 'delete') {
          var delIndices = [];
          var insIndices = [];
          while (idx < edits.length && edits[idx].type === 'delete') { delIndices.push(edits[idx].aIndex); idx++; }
          while (idx < edits.length && edits[idx].type === 'insert') { insIndices.push(edits[idx].bIndex); idx++; }
          var pairs = Math.min(delIndices.length, insIndices.length);
          for (var p = 0; p < pairs; p++) {
            var di = delIndices[p];
            var ii = insIndices[p];
            var wd = renderInlineWordDiff(oldList.items[di], newList.items[ii]);
            if (wd.similarity >= 0.3) {
              nodes.push({ indent: newMeta[ii].indent, ordered: newMeta[ii].ordered, html: wd.html });
            } else {
              nodes.push({
                indent: oldMeta[di].indent,
                ordered: oldMeta[di].ordered,
                html: '<del class="md-del">' + renderCheckboxOrInline(oldList.items[di], ctxBefore) + '</del>'
              });
              nodes.push({
                indent: newMeta[ii].indent,
                ordered: newMeta[ii].ordered,
                html: '<ins class="md-ins">' + renderCheckboxOrInline(newList.items[ii], ctxAfter) + '</ins>'
              });
            }
          }
          for (var p2 = pairs; p2 < delIndices.length; p2++) {
            var di2 = delIndices[p2];
            nodes.push({
              indent: oldMeta[di2].indent,
              ordered: oldMeta[di2].ordered,
              html: '<del class="md-del">' + renderCheckboxOrInline(oldList.items[di2], ctxBefore) + '</del>'
            });
          }
          for (var p3 = pairs; p3 < insIndices.length; p3++) {
            var ii2 = insIndices[p3];
            nodes.push({
              indent: newMeta[ii2].indent,
              ordered: newMeta[ii2].ordered,
              html: '<ins class="md-ins">' + renderCheckboxOrInline(newList.items[ii2], ctxAfter) + '</ins>'
            });
          }
        } else {
          var insMeta = newMeta[ed.bIndex];
          nodes.push({
            indent: insMeta.indent,
            ordered: insMeta.ordered,
            html: '<ins class="md-ins">' + renderCheckboxOrInline(newList.items[ed.bIndex], ctxAfter) + '</ins>'
          });
          idx++;
        }
      }
      if (nodes.length === 0) {
        var emptyTag = newList.ordered ? 'ol' : 'ul';
        return '<' + emptyTag + '></' + emptyTag + '>';
      }
      return renderListNodes(nodes, 0, nodes[0].indent, newList.ordered, renderCtx, '', function (n) { return n.html; }).html;
    }

    function diffFrontmatter(oldFm, newFm) {
      var oldMap = Object.create(null);
      var newMap = Object.create(null);
      var keys = [];
      (oldFm.fields || []).forEach(function (f) {
        oldMap[f.key] = f.value;
        if (keys.indexOf(f.key) === -1) keys.push(f.key);
      });
      (newFm.fields || []).forEach(function (f) {
        newMap[f.key] = f.value;
        if (keys.indexOf(f.key) === -1) keys.push(f.key);
      });
      var rows = keys.map(function (k) {
        var inOld = Object.prototype.hasOwnProperty.call(oldMap, k);
        var inNew = Object.prototype.hasOwnProperty.call(newMap, k);
        if (!inOld && inNew) {
          return '<tr class="tbl-row-add"><th>' + escapeHtml(k) + '</th><td><ins class="md-ins">' + escapeHtml(newMap[k]) + '</ins></td></tr>';
        }
        if (inOld && !inNew) {
          return '<tr class="tbl-row-del"><th>' + escapeHtml(k) + '</th><td><del class="md-del">' + escapeHtml(oldMap[k]) + '</del></td></tr>';
        }
        if (oldMap[k] !== newMap[k]) {
          return '<tr><th>' + escapeHtml(k) + '</th><td class="tbl-cell-mod">' + renderInlineWordDiff(oldMap[k], newMap[k]).html + '</td></tr>';
        }
        return '<tr><th>' + escapeHtml(k) + '</th><td>' + escapeHtml(newMap[k]) + '</td></tr>';
      }).join('');
      return '<div class="md-frontmatter"><div class="md-frontmatter-title">YAML Frontmatter</div>' +
        '<table class="md-table md-frontmatter-table"><tbody>' + rows + '</tbody></table></div>';
    }

    function diffCodeBlock(oldBlk, newBlk) {
      var ops = DiffEngine.diffLines(oldBlk.code || '', newBlk.code || '');
      var linesHtml = ops.map(function (op) {
        if (op.type === 'delete') {
          return '<span class="md-code-line is-del">- ' + escapeHtml(op.text) + '</span>';
        }
        if (op.type === 'insert') {
          return '<span class="md-code-line is-add">+ ' + escapeHtml(op.text) + '</span>';
        }
        return '<span class="md-code-line is-eq">  ' + escapeHtml(op.text) + '</span>';
      }).join('\n');
      var lang = newBlk.lang || oldBlk.lang || '';
      return renderCodeBlockHtml(lang, linesHtml, '', true);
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
      if (oldBlk.type === 'frontmatter' && newBlk.type === 'frontmatter') {
        return diffFrontmatter(oldBlk, newBlk);
      }
      if (oldBlk.type === 'heading' && newBlk.type === 'heading') {
        var lvl = Math.min(6, Math.max(1, newBlk.level));
        return '<h' + lvl + '>' + renderInlineWordDiff(oldBlk.text, newBlk.text).html + '</h' + lvl + '>';
      }
      if (oldBlk.type === 'paragraph' && newBlk.type === 'paragraph') {
        return '<p>' + renderInlineWordDiff(oldBlk.text, newBlk.text).html + '</p>';
      }
      if (oldBlk.type === 'blockquote' && newBlk.type === 'blockquote') {
        var diffHtml = renderInlineWordDiff(oldBlk.text, newBlk.text).html;
        var cType = newBlk.calloutType || oldBlk.calloutType;
        if (cType) {
          return renderCalloutHtml(cType, diffHtml, '');
        }
        return '<blockquote>' + diffHtml + '</blockquote>';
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
          var singleHtml = renderSingleBlock(nb, '', ctxAfter);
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
            html: assetChanged ? renderImageDiffGrid(obEq, nb, renderCtx) : singleHtml,
            cleanHtml: singleHtml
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
              var ab = inss[jc++];
              var addHtml = renderSingleBlock(ab, '', ctxAfter);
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
              var mob = dels[dc++];
              var mnb = inss[jc++];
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
                html: renderModifiedBlockPair(mob, mnb, renderCtx),
                cleanHtml: renderSingleBlock(mnb, '', ctxAfter)
              });
            }
          }
        } else {
          var addBlk = newBlocks[ed.bIndex];
          var addBlkHtml = renderSingleBlock(addBlk, '', ctxAfter);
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

    function extractToc(blocks, commentsByBlock, isResolvedFn) {
      var entries = [];
      var cur = null;
      var list = blocks || [];
      var byBlk = commentsByBlock || {};
      for (var i = 0; i < list.length; i++) {
        var b = list[i];
        if (b.type === 'heading' && b.status !== 'deleted') {
          cur = {
            blockIndex: b.blockIndex,
            level: b.level || 1,
            text: b.text || b.excerpt || '',
            startLine: b.startLine,
            hasChanges: b.status !== 'equal',
            openComments: 0,
            blockers: 0
          };
          entries.push(cur);
        } else if (cur && b.status !== 'equal') {
          cur.hasChanges = true;
        }
        if (cur) {
          var bComments = byBlk[b.blockIndex] || [];
          for (var j = 0; j < bComments.length; j++) {
            var cm = bComments[j];
            if (typeof isResolvedFn === 'function' && isResolvedFn(cm.id)) continue;
            cur.openComments++;
            if (cm.category === 'blocker') cur.blockers++;
          }
        }
      }
      return entries;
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
      buildVisualHunks: buildVisualHunks,
      extractToc: extractToc
    };
  })();

