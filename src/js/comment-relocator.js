  /* ========================================================================
   * 5B. COMMENT RELOCATOR (Multi-Round & Version-Rotation Anchor Resolver)
   * ======================================================================== */
  var CommentRelocator = (function () {
    function splitLinesRaw(text) {
      var norm = DiffEngine.normalizeLineEndings(text || '');
      if (norm === '') return [];
      var lines = norm.split('\n');
      if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
      return lines;
    }

    function computeSectionHeadings(lines) {
      var headings = new Array(lines.length);
      var current = '';
      for (var i = 0; i < lines.length; i++) {
        var m = lines[i].match(/^(#{1,6}\s+.+)$/);
        if (m) current = m[1].trim();
        headings[i] = current;
      }
      return headings;
    }

    function captureAnchor(file, side, lineNumber, quote) {
      if (!file || !lineNumber) return null;
      var text = side === 'before' ? file.oldText : file.newText;
      var lines = splitLinesRaw(text);
      if (lineNumber < 1 || lineNumber > lines.length) return null;
      var headings = computeSectionHeadings(lines);
      var idx = lineNumber - 1;
      var anchor = {
        lineNumber: lineNumber,
        side: side || 'after',
        exactText: lines[idx].slice(0, 400),
        contextBefore: idx > 0 ? lines[idx - 1].slice(0, 200) : '',
        contextAfter: idx + 1 < lines.length ? lines[idx + 1].slice(0, 200) : '',
        sectionHeading: headings[idx] || ''
      };
      if (quote && typeof quote === 'object' && String(quote.exact || '').trim()) {
        anchor.quote = {
          exact: String(quote.exact).trim().slice(0, 300),
          prefix: String(quote.prefix || '').slice(-40),
          suffix: String(quote.suffix || '').slice(0, 40)
        };
      }
      return anchor;
    }

    function stripMdInline(str) {
      return String(str || '')
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/[`*_~]/g, '');
    }

    function findLineByQuote(lines, headings, quote, sectionHeading) {
      if (!lines || !quote || !quote.exact) return null;
      var qTrim = String(quote.exact).trim();
      if (qTrim.length < 2) return null;
      var qLower = qTrim.toLowerCase();
      var prefixLower = String(quote.prefix || '').trim().toLowerCase();
      var suffixLower = String(quote.suffix || '').trim().toLowerCase();

      var bestLn = -1;
      var bestScore = -1;
      for (var i = 0; i < lines.length; i++) {
        var raw = lines[i];
        var plain = stripMdInline(raw);
        var rawLow = raw.toLowerCase();
        var plainLow = plain.toLowerCase();
        var idx = rawLow.indexOf(qLower);
        if (idx === -1) idx = plainLow.indexOf(qLower);
        if (idx === -1) continue;

        var score = 1;
        if (rawLow.indexOf(qLower) !== -1) score += 0.5;
        if (prefixLower && (rawLow.indexOf(prefixLower) !== -1 || plainLow.indexOf(prefixLower) !== -1)) score += 1.5;
        if (suffixLower && (rawLow.indexOf(suffixLower) !== -1 || plainLow.indexOf(suffixLower) !== -1)) score += 1.5;
        if (sectionHeading && headings && headings[i] === sectionHeading) score += 1.0;
        if (score > bestScore) {
          bestScore = score;
          bestLn = i + 1;
        }
      }
      return bestLn !== -1 ? { lineNumber: bestLn } : null;
    }

    function findBestLine(lines, headings, anchor) {
      if (!lines || lines.length === 0) return null;
      var targetTrim = String(anchor.exactText || '').trim();
      var origLn = anchor.lineNumber;

      // Blank line anchor matching
      if (!targetTrim) {
        if (origLn && origLn >= 1 && origLn <= lines.length && !lines[origLn - 1].trim()) {
          var bPrevOk = !anchor.contextBefore || (origLn > 1 && lines[origLn - 2].trim() === anchor.contextBefore.trim());
          var bNextOk = !anchor.contextAfter || (origLn < lines.length && lines[origLn].trim() === anchor.contextAfter.trim());
          if (bPrevOk || bNextOk) return { lineNumber: origLn, level: 'exact', confidence: 1 };
        }
        if (anchor.contextBefore || anchor.contextAfter) {
          var bestBlank = -1;
          var bestBlankScore = -1;
          for (var bi = 0; bi < lines.length; bi++) {
            if (lines[bi].trim()) continue;
            var bs = 0;
            if (anchor.contextBefore && bi > 0 && lines[bi - 1].trim() === anchor.contextBefore.trim()) bs += 2;
            if (anchor.contextAfter && bi + 1 < lines.length && lines[bi + 1].trim() === anchor.contextAfter.trim()) bs += 2;
            if (anchor.sectionHeading && headings[bi] === anchor.sectionHeading) bs += 1;
            if (bs > bestBlankScore) {
              bestBlankScore = bs;
              bestBlank = bi + 1;
            }
          }
          if (bestBlank !== -1 && bestBlankScore >= 2) {
            return { lineNumber: bestBlank, level: bestBlank === origLn ? 'exact' : 'relocated', confidence: 0.9 };
          }
        }
        return null;
      }

      // Level 1: Exact match at same lineNumber
      if (origLn && origLn >= 1 && origLn <= lines.length && lines[origLn - 1].trim() === targetTrim) {
        return { lineNumber: origLn, level: 'exact', confidence: 1 };
      }

      // Level 2: Exact text match elsewhere (disambiguated by context + section + proximity)
      var exactMatches = [];
      for (var i = 0; i < lines.length; i++) {
        if (lines[i].trim() === targetTrim) {
          var sc = 0;
          if (anchor.contextBefore && i > 0 && lines[i - 1].trim() === anchor.contextBefore.trim()) sc += 2;
          if (anchor.contextAfter && i + 1 < lines.length && lines[i + 1].trim() === anchor.contextAfter.trim()) sc += 2;
          if (anchor.sectionHeading && headings[i] === anchor.sectionHeading) sc += 1;
          if (origLn) sc -= Math.abs((i + 1) - origLn) * 0.0001;
          exactMatches.push({ lineNumber: i + 1, score: sc });
        }
      }
      if (exactMatches.length > 0) {
        exactMatches.sort(function (a, b) { return b.score - a.score; });
        return { lineNumber: exactMatches[0].lineNumber, level: 'relocated', confidence: 0.95 };
      }

      // Level 3: Fuzzy match via wordDiff similarity >= 0.50
      if (targetTrim.length >= 4) {
        var bestLn = -1;
        var bestSim = 0;
        var bestRawSim = 0;
        for (var j = 0; j < lines.length; j++) {
          var candTrim = lines[j].trim();
          if (!candTrim) continue;
          var wd = DiffEngine.wordDiff(targetTrim, candTrim);
          if (wd.similarity < 0.50) continue;
          var score = wd.similarity;
          if (anchor.sectionHeading && headings[j] === anchor.sectionHeading) score += 0.08;
          if (anchor.contextBefore && j > 0 && lines[j - 1].trim() === anchor.contextBefore.trim()) score += 0.06;
          if (anchor.contextAfter && j + 1 < lines.length && lines[j + 1].trim() === anchor.contextAfter.trim()) score += 0.06;
          if (score > bestSim) {
            bestSim = score;
            bestRawSim = wd.similarity;
            bestLn = j + 1;
          }
        }
        if (bestLn !== -1) {
          return { lineNumber: bestLn, level: 'fuzzy', confidence: bestRawSim };
        }
      }

      return null;
    }

    function projectOldLineThroughOps(oldLineNum, ops, anchor, newHeadings) {
      if (!ops || !oldLineNum) return null;
      var i = 0;
      while (i < ops.length) {
        var op = ops[i];
        if (op.type === 'equal') {
          if (op.oldLine === oldLineNum) {
            return { side: 'after', lineNumber: op.newLine, status: 'relocated', note: 'Proyectado desde L' + oldLineNum };
          }
          i++;
        } else if (op.type === 'delete') {
          var dels = [];
          var inss = [];
          var targetDelIdx = -1;
          while (i < ops.length && ops[i].type === 'delete') {
            if (ops[i].oldLine === oldLineNum) targetDelIdx = dels.length;
            dels.push(ops[i]);
            i++;
          }
          while (i < ops.length && ops[i].type === 'insert') {
            inss.push(ops[i]);
            i++;
          }
          if (targetDelIdx !== -1) {
            if (inss.length > 0) {
              var pairs = DiffEngine.matchDeleteInsertBlock(dels, inss, 0.30);
              var matched = pairs.find(function (p) { return p.dIdx === targetDelIdx; });
              if (matched) {
                return {
                  side: 'after',
                  lineNumber: inss[matched.iIdx].newLine,
                  status: 'projected',
                  note: 'Proyectado desde versión anterior (L' + oldLineNum + ')'
                };
              }
              var usedIns = new Set();
              pairs.forEach(function (p) { usedIns.add(p.iIdx); });
              var bestUnmatched = null;
              var bestDist = Infinity;
              for (var ui = 0; ui < inss.length; ui++) {
                if (!usedIns.has(ui) && inss[ui].text.trim()) {
                  var candNewLn = inss[ui].newLine;
                  if (anchor && anchor.sectionHeading && newHeadings && newHeadings[candNewLn - 1] !== anchor.sectionHeading) {
                    continue;
                  }
                  var dist = Math.abs(ui - targetDelIdx);
                  if (dist < bestDist) {
                    bestDist = dist;
                    bestUnmatched = inss[ui];
                  }
                }
              }
              if (bestUnmatched) {
                return {
                  side: 'after',
                  lineNumber: bestUnmatched.newLine,
                  status: 'projected',
                  note: 'Proyectado desde versión anterior (L' + oldLineNum + ')'
                };
              }
            }
            return {
              side: 'before',
              lineNumber: oldLineNum,
              status: 'on_deleted',
              note: 'Línea eliminada en la nueva versión'
            };
          }
        } else {
          i++;
        }
      }
      return null;
    }

    function findHeadingFallback(lines, sectionHeading) {
      if (!sectionHeading) return null;
      var target = sectionHeading.trim();
      for (var i = 0; i < lines.length; i++) {
        if (lines[i].trim() === target) return i + 1;
      }
      var bestLn = -1;
      var bestSim = 0;
      for (var j = 0; j < lines.length; j++) {
        if (!/^#{1,6}\s+/.test(lines[j])) continue;
        var sim = DiffEngine.wordDiff(target, lines[j].trim()).similarity;
        if (sim >= 0.65 && sim > bestSim) {
          bestSim = sim;
          bestLn = j + 1;
        }
      }
      return bestLn !== -1 ? bestLn : null;
    }

    function relocateCommentForFile(comment, file) {
      if (!comment || comment.scope === 'file' || !comment.lineNumber || !file) {
        return { side: comment ? comment.side : null, lineNumber: comment ? comment.lineNumber : null, status: 'exact', note: '' };
      }

      var anchor = comment.anchor || {
        lineNumber: comment.lineNumber,
        side: comment.side || 'after',
        exactText: comment.excerpt || '',
        contextBefore: '',
        contextAfter: '',
        sectionHeading: ''
      };

      var oldLines = splitLinesRaw(file.oldText);
      var newLines = splitLinesRaw(file.newText);
      var oldHeadings = computeSectionHeadings(oldLines);
      var newHeadings = computeSectionHeadings(newLines);

      // If comment was created on 'before' in the current round and still matches exact at that line in antes/
      if (anchor.side === 'before' && anchor.lineNumber >= 1 && anchor.lineNumber <= oldLines.length) {
        var oldExactSame = anchor.exactText.trim()
          ? oldLines[anchor.lineNumber - 1].trim() === anchor.exactText.trim()
          : !oldLines[anchor.lineNumber - 1].trim();
        if (oldExactSame) {
          return { side: 'before', lineNumber: anchor.lineNumber, status: 'exact', note: '' };
        }
      }

      // 1. Search directly in despues/ (newLines)
      var newHit = findBestLine(newLines, newHeadings, anchor);
      if (newHit) {
        if (newHit.level === 'exact') {
          return {
            side: 'after',
            lineNumber: newHit.lineNumber,
            status: anchor.side === 'after' ? 'exact' : 'relocated',
            note: anchor.side === 'after' ? '' : 'Reubicado en la nueva versión'
          };
        }
        if (newHit.level === 'relocated') {
          return {
            side: 'after',
            lineNumber: newHit.lineNumber,
            status: 'relocated',
            note: 'Movido de L' + anchor.lineNumber + ' a L' + newHit.lineNumber
          };
        }
        return {
          side: 'after',
          lineNumber: newHit.lineNumber,
          status: 'fuzzy',
          note: 'Texto editado (original L' + anchor.lineNumber + ')'
        };
      }

      // 1b. If full line wasn't matched (e.g. paragraph split/merged), try inline quote anchor
      if (anchor.quote && anchor.quote.exact) {
        var qHit = findLineByQuote(newLines, newHeadings, anchor.quote, anchor.sectionHeading);
        if (qHit) {
          return {
            side: 'after',
            lineNumber: qHit.lineNumber,
            status: 'relocated',
            note: 'Cita reubicada (antes L' + anchor.lineNumber + ')'
          };
        }
      }

      // 2. Version-rotation projection: find in antes/ (oldLines) and project through file.ops
      var oldHit = findBestLine(oldLines, oldHeadings, anchor);
      if (oldHit) {
        var projected = projectOldLineThroughOps(oldHit.lineNumber, file.ops, anchor, newHeadings);
        if (projected) return projected;
        return {
          side: 'before',
          lineNumber: oldHit.lineNumber,
          status: 'on_deleted',
          note: 'Solo encontrado en versión anterior (L' + oldHit.lineNumber + ')'
        };
      }

      // 3. Fallback to nearest sectionHeading in despues/
      var secLn = findHeadingFallback(newLines, anchor.sectionHeading);
      if (secLn) {
        return {
          side: 'after',
          lineNumber: secLn,
          status: 'section_fallback',
          note: 'Párrafo modificado · anclado a "' + anchor.sectionHeading + '"'
        };
      }

      // 4. Outdated (section/text gone)
      return {
        side: null,
        lineNumber: null,
        status: 'outdated',
        note: 'Desactualizado (original: L' + anchor.lineNumber + ')'
      };
    }

    function relocateCommentsForFile(comments, file) {
      var map = Object.create(null);
      var list = comments || [];
      for (var i = 0; i < list.length; i++) {
        var c = list[i];
        if (!c.parentId) {
          map[c.id] = relocateCommentForFile(c, file);
        }
      }
      return map;
    }

    return {
      captureAnchor: captureAnchor,
      relocateCommentForFile: relocateCommentForFile,
      relocateCommentsForFile: relocateCommentsForFile
    };
  })();

