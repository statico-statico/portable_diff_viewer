  /* ========================================================================
   * 1. DIFF ENGINE (Myers O(ND) + Word-Diff + Hunks + Split Rows)
   * ======================================================================== */
  var DiffEngine = (function () {
    var MAX_D = 1500;
    var MAX_MYERS_STEPS = 1200000;

    function normalizeLineEndings(str) {
      return String(str == null ? '' : str).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    }

    function splitLines(text) {
      var norm = normalizeLineEndings(text);
      if (norm === '') return [];
      var lines = norm.split('\n');
      if (lines.length > 0 && lines[lines.length - 1] === '') {
        lines.pop();
      }
      return lines;
    }

    function normWhitespace(line) {
      return line.trim().replace(/\s+/g, ' ');
    }

    // Linear-space Myers (divide-and-conquer middle snake) with bounded work/memory
    function findMiddleSnake(a, aStart, aEnd, b, bStart, bEnd, eqFn, vf, vb, maxHalf, budget) {
      var n = aEnd - aStart;
      var m = bEnd - bStart;
      var delta = n - m;
      var odd = (delta & 1) !== 0;
      var dMax = Math.min(Math.ceil((n + m) / 2), maxHalf);
      var offset = dMax + 1;

      vf[offset + 1] = 0;
      vb[offset + 1] = 0;

      for (var d = 0; d <= dMax; d++) {
        budget.steps += 2 * (d + 1);
        if (budget.steps > MAX_MYERS_STEPS) return null;

        for (var k = -d; k <= d; k += 2) {
          var xStart;
          if (k === -d || (k !== d && vf[offset + k - 1] < vf[offset + k + 1])) {
            xStart = vf[offset + k + 1];
          } else {
            xStart = vf[offset + k - 1] + 1;
          }
          var yStart = xStart - k;
          var x = xStart;
          var y = yStart;
          while (x < n && y < m && eqFn(a[aStart + x], b[bStart + y])) {
            x++;
            y++;
          }
          vf[offset + k] = x;

          if (odd && d >= 1) {
            var c = delta - k;
            if (c >= -(d - 1) && c <= (d - 1) &&
                xStart >= 0 && yStart >= 0 && x <= n && y <= m &&
                x + vb[offset + c] >= n) {
              return { xStart: xStart, yStart: yStart, xEnd: x, yEnd: y };
            }
          }
        }

        for (var bc = -d; bc <= d; bc += 2) {
          var uStart;
          if (bc === -d || (bc !== d && vb[offset + bc - 1] < vb[offset + bc + 1])) {
            uStart = vb[offset + bc + 1];
          } else {
            uStart = vb[offset + bc - 1] + 1;
          }
          var vStart = uStart - bc;
          var u = uStart;
          var v = vStart;
          while (u < n && v < m && eqFn(a[aEnd - 1 - u], b[bEnd - 1 - v])) {
            u++;
            v++;
          }
          vb[offset + bc] = u;

          if (!odd) {
            var fk = delta - bc;
            if (fk >= -d && fk <= d &&
                uStart >= 0 && vStart >= 0 && u <= n && v <= m &&
                vf[offset + fk] + u >= n) {
              return {
                xStart: n - u,
                yStart: m - v,
                xEnd: n - uStart,
                yEnd: m - vStart
              };
            }
          }
        }
      }

      return null;
    }

    function appendFallbackRange(a, aStart, aEnd, b, bStart, bEnd, eqFn, out) {
      var subA = a.slice(aStart, aEnd);
      var subB = b.slice(bStart, bEnd);
      var fb = fallbackSequenceDiff(subA, subB, eqFn);
      for (var f = 0; f < fb.length; f++) {
        var op = fb[f];
        out.push({
          type: op.type,
          aIndex: op.aIndex !== -1 ? aStart + op.aIndex : -1,
          bIndex: op.bIndex !== -1 ? bStart + op.bIndex : -1
        });
      }
    }

    function myersDivide(a, aStart, aEnd, b, bStart, bEnd, eqFn, vf, vb, maxHalf, budget, out) {
      while (aStart < aEnd && bStart < bEnd && eqFn(a[aStart], b[bStart])) {
        out.push({ type: 'equal', aIndex: aStart, bIndex: bStart });
        aStart++;
        bStart++;
      }
      var suffixCount = 0;
      while (aStart < aEnd && bStart < bEnd && eqFn(a[aEnd - 1], b[bEnd - 1])) {
        aEnd--;
        bEnd--;
        suffixCount++;
      }

      var n = aEnd - aStart;
      var m = bEnd - bStart;
      if (n === 0) {
        for (var j = bStart; j < bEnd; j++) {
          out.push({ type: 'insert', aIndex: -1, bIndex: j });
        }
      } else if (m === 0) {
        for (var i = aStart; i < aEnd; i++) {
          out.push({ type: 'delete', aIndex: i, bIndex: -1 });
        }
      } else {
        var snake = findMiddleSnake(a, aStart, aEnd, b, bStart, bEnd, eqFn, vf, vb, maxHalf, budget);
        if (!snake || (snake.xStart === n && snake.yStart === m) || (snake.xEnd === 0 && snake.yEnd === 0)) {
          appendFallbackRange(a, aStart, aEnd, b, bStart, bEnd, eqFn, out);
        } else {
          myersDivide(a, aStart, aStart + snake.xStart, b, bStart, bStart + snake.yStart, eqFn, vf, vb, maxHalf, budget, out);
          for (var s = 0; s < snake.xEnd - snake.xStart; s++) {
            out.push({ type: 'equal', aIndex: aStart + snake.xStart + s, bIndex: bStart + snake.yStart + s });
          }
          myersDivide(a, aStart + snake.xEnd, aEnd, b, bStart + snake.yEnd, bEnd, eqFn, vf, vb, maxHalf, budget, out);
        }
      }

      for (var k = 0; k < suffixCount; k++) {
        out.push({ type: 'equal', aIndex: aEnd + k, bIndex: bEnd + k });
      }
    }

    function canonicalizeEditOrder(edits) {
      if (!edits || edits.length < 2) return edits;
      var res = [];
      var i = 0;
      while (i < edits.length) {
        if (edits[i].type === 'equal') {
          res.push(edits[i++]);
          continue;
        }
        var dels = [];
        var inss = [];
        while (i < edits.length && edits[i].type !== 'equal') {
          if (edits[i].type === 'delete') dels.push(edits[i]);
          else inss.push(edits[i]);
          i++;
        }
        for (var d = 0; d < dels.length; d++) res.push(dels[d]);
        for (var ins = 0; ins < inss.length; ins++) res.push(inss[ins]);
      }
      return res;
    }

    function myersRaw(a, b, eqFn) {
      var n = a.length;
      var m = b.length;
      if (n === 0 && m === 0) return [];

      var out = [];
      var prefix = 0;
      while (prefix < n && prefix < m && eqFn(a[prefix], b[prefix])) {
        out.push({ type: 'equal', aIndex: prefix, bIndex: prefix });
        prefix++;
      }

      var aEnd = n;
      var bEnd = m;
      var suffixCount = 0;
      while (aEnd > prefix && bEnd > prefix && eqFn(a[aEnd - 1], b[bEnd - 1])) {
        aEnd--;
        bEnd--;
        suffixCount++;
      }

      var remA = aEnd - prefix;
      var remB = bEnd - prefix;
      if (remA === 0) {
        for (var j = prefix; j < bEnd; j++) {
          out.push({ type: 'insert', aIndex: -1, bIndex: j });
        }
      } else if (remB === 0) {
        for (var i = prefix; i < aEnd; i++) {
          out.push({ type: 'delete', aIndex: i, bIndex: -1 });
        }
      } else {
        var maxHalf = Math.min(Math.ceil((remA + remB) / 2), MAX_D);
        var bufLen = 2 * maxHalf + 3;
        var vf = new Int32Array(bufLen);
        var vb = new Int32Array(bufLen);
        myersDivide(a, prefix, aEnd, b, prefix, bEnd, eqFn, vf, vb, maxHalf, { steps: 0 }, out);
      }

      for (var k = 0; k < suffixCount; k++) {
        out.push({ type: 'equal', aIndex: aEnd + k, bIndex: bEnd + k });
      }
      return canonicalizeEditOrder(out);
    }

    // Safe fallback for gigantic divergent files exceeding MAX_D
    function fallbackSequenceDiff(a, b, eqFn) {
      var ops = [];
      var ai = 0;
      var bi = 0;
      while (ai < a.length && bi < b.length) {
        if (eqFn(a[ai], b[bi])) {
          ops.push({ type: 'equal', aIndex: ai, bIndex: bi });
          ai++;
          bi++;
        } else {
          // Look ahead up to 40 lines for a match
          var foundA = -1;
          var foundB = -1;
          for (var look = 1; look <= 40 && (ai + look < a.length || bi + look < b.length); look++) {
            if (bi + look < b.length && eqFn(a[ai], b[bi + look])) {
              foundA = ai;
              foundB = bi + look;
              break;
            }
            if (ai + look < a.length && eqFn(a[ai + look], b[bi])) {
              foundA = ai + look;
              foundB = bi;
              break;
            }
          }
          if (foundA !== -1) {
            while (ai < foundA) { ops.push({ type: 'delete', aIndex: ai, bIndex: -1 }); ai++; }
            while (bi < foundB) { ops.push({ type: 'insert', aIndex: -1, bIndex: bi }); bi++; }
          } else {
            ops.push({ type: 'delete', aIndex: ai, bIndex: -1 });
            ops.push({ type: 'insert', aIndex: -1, bIndex: bi });
            ai++;
            bi++;
          }
        }
      }
      while (ai < a.length) { ops.push({ type: 'delete', aIndex: ai, bIndex: -1 }); ai++; }
      while (bi < b.length) { ops.push({ type: 'insert', aIndex: -1, bIndex: bi }); bi++; }
      return ops;
    }

    function findUniqueLineAnchors(a, b) {
      var countA = Object.create(null);
      var posA = Object.create(null);
      for (var i = 0; i < a.length; i++) {
        var lineA = a[i];
        if (!lineA.trim()) continue;
        countA[lineA] = (countA[lineA] || 0) + 1;
        posA[lineA] = i;
      }
      var countB = Object.create(null);
      var posB = Object.create(null);
      for (var j = 0; j < b.length; j++) {
        var lineB = b[j];
        if (!lineB.trim()) continue;
        countB[lineB] = (countB[lineB] || 0) + 1;
        posB[lineB] = j;
      }
      var candidates = [];
      for (var k = 0; k < a.length; k++) {
        var lk = a[k];
        if (countA[lk] === 1 && countB[lk] === 1) {
          candidates.push({ aIndex: posA[lk], bIndex: posB[lk] });
        }
      }
      if (candidates.length === 0) return [];

      // Longest Increasing Subsequence over bIndex
      var tails = [];
      var prev = new Int32Array(candidates.length);
      prev.fill(-1);
      for (var c = 0; c < candidates.length; c++) {
        var bVal = candidates[c].bIndex;
        var lo = 0;
        var hi = tails.length;
        while (lo < hi) {
          var mid = (lo + hi) >> 1;
          if (candidates[tails[mid]].bIndex < bVal) lo = mid + 1;
          else hi = mid;
        }
        if (lo > 0) prev[c] = tails[lo - 1];
        tails[lo] = c;
      }
      var lis = [];
      var cur = tails[tails.length - 1];
      while (cur !== -1) {
        lis.push(candidates[cur]);
        cur = prev[cur];
      }
      lis.reverse();
      return lis;
    }

    function patienceDiffRaw(a, b) {
      var anchors = findUniqueLineAnchors(a, b);
      if (anchors.length === 0) {
        return myersRaw(a, b, function (x, y) { return x === y; });
      }
      var edits = [];
      var prevA = 0;
      var prevB = 0;
      for (var k = 0; k <= anchors.length; k++) {
        var endA = k < anchors.length ? anchors[k].aIndex : a.length;
        var endB = k < anchors.length ? anchors[k].bIndex : b.length;
        if (prevA < endA || prevB < endB) {
          var subA = a.slice(prevA, endA);
          var subB = b.slice(prevB, endB);
          var subEdits = myersRaw(subA, subB, function (x, y) { return x === y; });
          for (var s = 0; s < subEdits.length; s++) {
            var se = subEdits[s];
            edits.push({
              type: se.type,
              aIndex: se.aIndex !== -1 ? prevA + se.aIndex : -1,
              bIndex: se.bIndex !== -1 ? prevB + se.bIndex : -1
            });
          }
        }
        if (k < anchors.length) {
          edits.push({ type: 'equal', aIndex: endA, bIndex: endB });
          prevA = endA + 1;
          prevB = endB + 1;
        }
      }
      return edits;
    }

    function mergeBlankBridgeOps(ops) {
      var out = [];
      var i = 0;
      while (i < ops.length) {
        if (ops[i].type === 'equal') {
          out.push(ops[i]);
          i++;
          continue;
        }
        // Start of a change region; see if it is followed by <= 3 blank equal lines and another change
        var spanStart = i;
        var spanEnd = i;
        while (spanEnd < ops.length) {
          while (spanEnd < ops.length && ops[spanEnd].type !== 'equal') spanEnd++;
          var eqStart = spanEnd;
          var eqEnd = eqStart;
          while (eqEnd < ops.length && ops[eqEnd].type === 'equal' && ops[eqEnd].text.trim() === '') {
            eqEnd++;
          }
          var blankLen = eqEnd - eqStart;
          if (blankLen > 0 && blankLen <= 3 && eqEnd < ops.length && ops[eqEnd].type !== 'equal') {
            spanEnd = eqEnd;
          } else {
            break;
          }
        }

        // Check if this span actually contains any blank equal bridges
        var hasBridge = false;
        for (var k = spanStart; k < spanEnd; k++) {
          if (ops[k].type === 'equal') { hasBridge = true; break; }
        }
        if (!hasBridge) {
          while (i < spanEnd) { out.push(ops[i]); i++; }
        } else {
          var delPart = [];
          var insPart = [];
          for (var m = spanStart; m < spanEnd; m++) {
            var op = ops[m];
            if (op.type === 'delete') {
              delPart.push(op);
            } else if (op.type === 'insert') {
              insPart.push(op);
            } else {
              delPart.push({ type: 'delete', oldLine: op.oldLine, newLine: null, text: op.text });
              insPart.push({ type: 'insert', oldLine: null, newLine: op.newLine, text: op.text });
            }
          }
          for (var d = 0; d < delPart.length; d++) out.push(delPart[d]);
          for (var n = 0; n < insPart.length; n++) out.push(insPart[n]);
          i = spanEnd;
        }
      }
      return out;
    }

    function diffLines(oldText, newText, options) {
      var opts = options || {};
      var ignoreWs = !!opts.ignoreWhitespace;
      var oldLines = splitLines(oldText);
      var newLines = splitLines(newText);

      var cmpOld = ignoreWs ? oldLines.map(normWhitespace) : oldLines;
      var cmpNew = ignoreWs ? newLines.map(normWhitespace) : newLines;

      var prefix = 0;
      while (prefix < cmpOld.length && prefix < cmpNew.length && cmpOld[prefix] === cmpNew[prefix]) {
        prefix++;
      }
      var suffix = 0;
      while (
        suffix < cmpOld.length - prefix &&
        suffix < cmpNew.length - prefix &&
        cmpOld[cmpOld.length - 1 - suffix] === cmpNew[cmpNew.length - 1 - suffix]
      ) {
        suffix++;
      }

      var result = [];
      for (var p = 0; p < prefix; p++) {
        result.push({ type: 'equal', oldLine: p + 1, newLine: p + 1, text: newLines[p] });
      }

      var midOld = cmpOld.slice(prefix, cmpOld.length - suffix);
      var midNew = cmpNew.slice(prefix, cmpNew.length - suffix);
      var midEdits = patienceDiffRaw(midOld, midNew);

      for (var i = 0; i < midEdits.length; i++) {
        var ed = midEdits[i];
        if (ed.type === 'equal') {
          var oi = prefix + ed.aIndex;
          var ni = prefix + ed.bIndex;
          result.push({ type: 'equal', oldLine: oi + 1, newLine: ni + 1, text: newLines[ni] });
        } else if (ed.type === 'delete') {
          var doi = prefix + ed.aIndex;
          result.push({ type: 'delete', oldLine: doi + 1, newLine: null, text: oldLines[doi] });
        } else {
          var dni = prefix + ed.bIndex;
          result.push({ type: 'insert', oldLine: null, newLine: dni + 1, text: newLines[dni] });
        }
      }

      var oldBase = oldLines.length - suffix;
      var newBase = newLines.length - suffix;
      for (var s = 0; s < suffix; s++) {
        result.push({
          type: 'equal',
          oldLine: oldBase + s + 1,
          newLine: newBase + s + 1,
          text: newLines[newBase + s]
        });
      }

      return splitMergedBlankEquals(mergeBlankBridgeOps(result), ignoreWs);
    }

    function splitMergedBlankEquals(ops, ignoreWs) {
      var out = [];
      var i = 0;
      while (i < ops.length) {
        if (ops[i].type !== 'delete') {
          out.push(ops[i]);
          i++;
          continue;
        }
        var dels = [];
        var inss = [];
        while (i < ops.length && ops[i].type === 'delete') { dels.push(ops[i]); i++; }
        while (i < ops.length && ops[i].type === 'insert') { inss.push(ops[i]); i++; }
        if (dels.length === 0 || inss.length === 0) {
          for (var a = 0; a < dels.length; a++) out.push(dels[a]);
          for (var b = 0; b < inss.length; b++) out.push(inss[b]);
          continue;
        }

        var pairs = matchDeleteInsertBlock(dels, inss, 0.40);
        var blankPairs = [];
        for (var p = 0; p < pairs.length; p++) {
          var dOp = dels[pairs[p].dIdx];
          var iOp = inss[pairs[p].iIdx];
          if (!dOp.text.trim() && !iOp.text.trim() && (ignoreWs || dOp.text === iOp.text)) {
            blankPairs.push(pairs[p]);
          }
        }
        if (blankPairs.length === 0) {
          for (var a2 = 0; a2 < dels.length; a2++) out.push(dels[a2]);
          for (var b2 = 0; b2 < inss.length; b2++) out.push(inss[b2]);
          continue;
        }

        var dc = 0;
        var ic = 0;
        for (var k = 0; k <= blankPairs.length; k++) {
          var dStop = k < blankPairs.length ? blankPairs[k].dIdx : dels.length;
          var iStop = k < blankPairs.length ? blankPairs[k].iIdx : inss.length;
          while (dc < dStop) out.push(dels[dc++]);
          while (ic < iStop) out.push(inss[ic++]);
          if (k < blankPairs.length) {
            var eqDel = dels[dc++];
            var eqIns = inss[ic++];
            out.push({ type: 'equal', oldLine: eqDel.oldLine, newLine: eqIns.newLine, text: eqIns.text });
          }
        }
      }
      return out;
    }

    function tokenizeWords(line) {
      if (!line) return [];
      var matches = String(line).match(/(\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_])/gu);
      return matches || [String(line)];
    }

    function wordDiff(oldLine, newLine) {
      var a = tokenizeWords(oldLine);
      var b = tokenizeWords(newLine);
      if (a.length === 0 && b.length === 0) {
        return { oldParts: [], newParts: [], similarity: 1 };
      }
      if (a.length === 0 || b.length === 0) {
        return {
          oldParts: a.length ? [{ text: oldLine, changed: true }] : [],
          newParts: b.length ? [{ text: newLine, changed: true }] : [],
          similarity: 0
        };
      }
      var edits = myersRaw(a, b, function (x, y) { return x === y; });
      var oldParts = [];
      var newParts = [];
      var eqChars = 0;
      var changedChars = 0;

      function pushPart(arr, text, changed) {
        if (!text) return;
        if (arr.length && arr[arr.length - 1].changed === changed) {
          arr[arr.length - 1].text += text;
        } else {
          arr.push({ text: text, changed: changed });
        }
      }

      for (var i = 0; i < edits.length; i++) {
        var ed = edits[i];
        if (ed.type === 'equal') {
          var tok = a[ed.aIndex];
          pushPart(oldParts, tok, false);
          pushPart(newParts, tok, false);
          if (tok.trim()) {
            eqChars += tok.length;
          }
        } else if (ed.type === 'delete') {
          var dt = a[ed.aIndex];
          pushPart(oldParts, dt, true);
          if (dt.trim()) changedChars += dt.length;
        } else {
          var it = b[ed.bIndex];
          pushPart(newParts, it, true);
          if (it.trim()) changedChars += it.length;
        }
      }
      var denom = 2 * eqChars + changedChars;
      var similarity = denom === 0 ? (oldLine === newLine ? 1 : 0.5) : (2 * eqChars) / denom;
      return { oldParts: oldParts, newParts: newParts, similarity: similarity };
    }

    // Order-preserving monotonic DP matching between deleted and inserted lines
    function matchDeleteInsertBlock(dels, inss, minSim) {
      var threshold = typeof minSim === 'number' ? minSim : 0.40;
      var nD = dels.length;
      var nI = inss.length;
      if (nD === 0 || nI === 0) return [];
      // Bound DP cost for pathological huge blocks
      if (nD * nI > 25000) {
        var greedy = [];
        var pCount = Math.min(nD, nI);
        for (var p = 0; p < pCount; p++) {
          var gwd = wordDiff(dels[p].text, inss[p].text);
          if (dels[p].text.trim() && inss[p].text.trim() && gwd.similarity >= threshold) {
            greedy.push({ dIdx: p, iIdx: p, wd: gwd });
          }
        }
        return greedy;
      }

      var scores = [];
      var wdCache = [];
      for (var r = 0; r < nD; r++) {
        scores[r] = new Float64Array(nI);
        wdCache[r] = new Array(nI);
        var dBlank = !dels[r].text.trim();
        for (var c = 0; c < nI; c++) {
          var iBlank = !inss[c].text.trim();
          if (dBlank && iBlank) {
            scores[r][c] = 0.01;
          } else if (!dBlank && !iBlank) {
            var wd = wordDiff(dels[r].text, inss[c].text);
            if (wd.similarity >= threshold) {
              scores[r][c] = wd.similarity;
              wdCache[r][c] = wd;
            } else {
              scores[r][c] = -1;
            }
          } else {
            scores[r][c] = -1;
          }
        }
      }

      var dp = [];
      for (var dr = 0; dr <= nD; dr++) dp[dr] = new Float64Array(nI + 1);
      for (var rr = nD - 1; rr >= 0; rr--) {
        for (var cc = nI - 1; cc >= 0; cc--) {
          var best = Math.max(dp[rr + 1][cc], dp[rr][cc + 1]);
          if (scores[rr][cc] > 0) {
            var cand = scores[rr][cc] + dp[rr + 1][cc + 1];
            if (cand > best) best = cand;
          }
          dp[rr][cc] = best;
        }
      }

      var pairs = [];
      var pr = 0;
      var pc = 0;
      while (pr < nD && pc < nI) {
        if (scores[pr][pc] > 0 && Math.abs(dp[pr][pc] - (scores[pr][pc] + dp[pr + 1][pc + 1])) < 1e-9) {
          pairs.push({ dIdx: pr, iIdx: pc, wd: wdCache[pr][pc] || null });
          pr++;
          pc++;
        } else if (dp[pr + 1][pc] >= dp[pr][pc + 1]) {
          pr++;
        } else {
          pc++;
        }
      }
      return pairs;
    }

    function annotateWordDiffs(ops) {
      var out = ops.map(function (op) { return Object.assign({}, op); });
      var i = 0;
      while (i < out.length) {
        if (out[i].type !== 'delete') {
          i++;
          continue;
        }
        var delStart = i;
        while (i < out.length && out[i].type === 'delete') i++;
        var insStart = i;
        while (i < out.length && out[i].type === 'insert') i++;
        var insEnd = i;

        var dels = out.slice(delStart, insStart);
        var inss = out.slice(insStart, insEnd);
        var pairs = matchDeleteInsertBlock(dels, inss, 0.40);
        for (var p = 0; p < pairs.length; p++) {
          var pair = pairs[p];
          if (pair.wd) {
            out[delStart + pair.dIdx].wordParts = pair.wd.oldParts;
            out[insStart + pair.iIdx].wordParts = pair.wd.newParts;
          }
        }
      }
      return out;
    }

    function buildHunks(ops, contextLines) {
      var ctx = typeof contextLines === 'number' ? contextLines : 3;
      var changeIndices = [];
      for (var i = 0; i < ops.length; i++) {
        if (ops[i].type !== 'equal') changeIndices.push(i);
      }
      if (changeIndices.length === 0) {
        return ops.length > 0 ? [{ type: 'collapsed', id: 'hunk_0', count: ops.length, ops: ops.slice() }] : [];
      }

      var keep = new Uint8Array(ops.length);
      for (var c = 0; c < changeIndices.length; c++) {
        var idx = changeIndices[c];
        var from = Math.max(0, idx - ctx);
        var to = Math.min(ops.length - 1, idx + ctx);
        for (var k = from; k <= to; k++) keep[k] = 1;
      }

      var items = [];
      var j = 0;
      var hunkCounter = 0;
      while (j < ops.length) {
        if (keep[j]) {
          items.push({ type: 'op', op: ops[j] });
          j++;
        } else {
          var collapsedOps = [];
          while (j < ops.length && !keep[j]) {
            collapsedOps.push(ops[j]);
            j++;
          }
          if (collapsedOps.length <= 2) {
            for (var x = 0; x < collapsedOps.length; x++) {
              items.push({ type: 'op', op: collapsedOps[x] });
            }
          } else {
            items.push({
              type: 'collapsed',
              id: 'hunk_' + (hunkCounter++),
              count: collapsedOps.length,
              ops: collapsedOps
            });
          }
        }
      }
      return items;
    }

    function buildSplitRows(ops) {
      var rows = [];
      var i = 0;
      while (i < ops.length) {
        var op = ops[i];
        if (op.type === 'equal') {
          rows.push({ left: op, right: op });
          i++;
        } else if (op.type === 'delete') {
          var dels = [];
          var inss = [];
          while (i < ops.length && ops[i].type === 'delete') { dels.push(ops[i]); i++; }
          while (i < ops.length && ops[i].type === 'insert') { inss.push(ops[i]); i++; }

          var pairs = matchDeleteInsertBlock(dels, inss, 0.40);
          var dc = 0;
          var ic = 0;
          for (var p = 0; p <= pairs.length; p++) {
            var dStop = p < pairs.length ? pairs[p].dIdx : dels.length;
            var iStop = p < pairs.length ? pairs[p].iIdx : inss.length;
            while (dc < dStop) {
              rows.push({ left: dels[dc++], right: null });
            }
            while (ic < iStop) {
              rows.push({ left: null, right: inss[ic++] });
            }
            if (p < pairs.length) {
              rows.push({ left: dels[dc++], right: inss[ic++] });
            }
          }
        } else {
          rows.push({ left: null, right: op });
          i++;
        }
      }
      return rows;
    }

    function buildSplitHunks(splitRows, contextLines) {
      var ctx = typeof contextLines === 'number' ? contextLines : 3;
      var changeIndices = [];
      for (var i = 0; i < splitRows.length; i++) {
        var r = splitRows[i];
        var isEq = r.left && r.right && r.left.type === 'equal' && r.right.type === 'equal';
        if (!isEq) changeIndices.push(i);
      }
      if (changeIndices.length === 0) {
        return splitRows.length > 0 ? [{ type: 'collapsed', id: 'shunk_0', count: splitRows.length, rows: splitRows.slice() }] : [];
      }

      var keep = new Uint8Array(splitRows.length);
      for (var c = 0; c < changeIndices.length; c++) {
        var idx = changeIndices[c];
        var from = Math.max(0, idx - ctx);
        var to = Math.min(splitRows.length - 1, idx + ctx);
        for (var k = from; k <= to; k++) keep[k] = 1;
      }

      var items = [];
      var j = 0;
      var hunkCounter = 0;
      while (j < splitRows.length) {
        if (keep[j]) {
          items.push({ type: 'row', row: splitRows[j] });
          j++;
        } else {
          var collapsedRows = [];
          while (j < splitRows.length && !keep[j]) {
            collapsedRows.push(splitRows[j]);
            j++;
          }
          if (collapsedRows.length <= 2) {
            for (var x = 0; x < collapsedRows.length; x++) {
              items.push({ type: 'row', row: collapsedRows[x] });
            }
          } else {
            items.push({
              type: 'collapsed',
              id: 'shunk_' + (hunkCounter++),
              count: collapsedRows.length,
              rows: collapsedRows
            });
          }
        }
      }
      return items;
    }

    function exportUnifiedDiff(file, opts) {
      if (!file) return '';
      var o = opts || {};
      var ctx = typeof o.contextLines === 'number' ? o.contextLines : 3;
      var ops = file.ops || diffLines(file.oldText || '', file.newText || '');
      var hasChanges = ops.some(function (op) { return op.type !== 'equal'; });
      if (!hasChanges) return '';

      var hunks = buildHunks(ops, ctx);
      var oldLabel = file.status === 'added' ? '/dev/null' : ('a/' + (file.oldPath || file.path));
      var newLabel = file.status === 'deleted' ? '/dev/null' : ('b/' + file.path);
      var out = ['--- ' + oldLabel, '+++ ' + newLabel];

      function emitHunk(hunkOps) {
        if (!hunkOps || hunkOps.length === 0) return;
        var oldCount = 0;
        var newCount = 0;
        var oldStart = null;
        var newStart = null;
        for (var i = 0; i < hunkOps.length; i++) {
          var op = hunkOps[i];
          if (op.type !== 'insert') {
            if (oldStart === null && op.oldLine != null) oldStart = op.oldLine;
            oldCount++;
          }
          if (op.type !== 'delete') {
            if (newStart === null && op.newLine != null) newStart = op.newLine;
            newCount++;
          }
        }
        if (oldStart === null) oldStart = oldCount === 0 ? 0 : 1;
        if (newStart === null) newStart = newCount === 0 ? 0 : 1;
        out.push('@@ -' + oldStart + ',' + oldCount + ' +' + newStart + ',' + newCount + ' @@');
        for (var j = 0; j < hunkOps.length; j++) {
          var item = hunkOps[j];
          var prefix = item.type === 'delete' ? '-' : (item.type === 'insert' ? '+' : ' ');
          out.push(prefix + item.text);
        }
      }

      var cur = [];
      for (var k = 0; k < hunks.length; k++) {
        if (hunks[k].type === 'op') {
          cur.push(hunks[k].op);
        } else {
          emitHunk(cur);
          cur = [];
        }
      }
      emitHunk(cur);
      return out.join('\n');
    }

    return {
      normalizeLineEndings: normalizeLineEndings,
      diffLines: diffLines,
      tokenizeWords: tokenizeWords,
      wordDiff: wordDiff,
      annotateWordDiffs: annotateWordDiffs,
      buildHunks: buildHunks,
      buildSplitRows: buildSplitRows,
      buildSplitHunks: buildSplitHunks,
      exportUnifiedDiff: exportUnifiedDiff,
      matchDeleteInsertBlock: matchDeleteInsertBlock,
      _myersRaw: myersRaw
    };
  })();

