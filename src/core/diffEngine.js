/* ========================================================================
 * 1. DIFF ENGINE (Linear-space Myers + Patience + Word-Diff + Hunks + Split)
 * ======================================================================== */

import { PerfLogger } from '../utils/perfLogger.js';

const MAX_D = 1500;
const MAX_MYERS_STEPS = 1200000;

function normalizeLineEndings(str) {
  return String(str == null ? '' : str).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function splitLines(text) {
  const norm = normalizeLineEndings(text);
  if (norm === '') return [];
  const lines = norm.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

function normWhitespace(line) {
  return line.trim().replace(/\s+/g, ' ');
}

function findMiddleSnake(a, aStart, aEnd, b, bStart, bEnd, eqFn, vf, vb, maxHalf, budget) {
  const n = aEnd - aStart;
  const m = bEnd - bStart;
  const delta = n - m;
  const odd = (delta & 1) !== 0;
  const dMax = Math.min(Math.ceil((n + m) / 2), maxHalf);
  const offset = dMax + 1;

  vf[offset + 1] = 0;
  vb[offset + 1] = 0;

  for (let d = 0; d <= dMax; d++) {
    budget.steps += 2 * (d + 1);
    if (budget.steps > MAX_MYERS_STEPS) return null;

    for (let k = -d; k <= d; k += 2) {
      let xStart;
      if (k === -d || (k !== d && vf[offset + k - 1] < vf[offset + k + 1])) {
        xStart = vf[offset + k + 1];
      } else {
        xStart = vf[offset + k - 1] + 1;
      }
      const yStart = xStart - k;
      let x = xStart;
      let y = yStart;
      while (x < n && y < m && eqFn(a[aStart + x], b[bStart + y])) {
        x++;
        y++;
      }
      vf[offset + k] = x;

      if (odd && d >= 1) {
        const c = delta - k;
        if (
          c >= -(d - 1) && c <= d - 1 &&
          xStart >= 0 && yStart >= 0 && x <= n && y <= m &&
          x + vb[offset + c] >= n
        ) {
          return { xStart, yStart, xEnd: x, yEnd: y };
        }
      }
    }

    for (let bc = -d; bc <= d; bc += 2) {
      let uStart;
      if (bc === -d || (bc !== d && vb[offset + bc - 1] < vb[offset + bc + 1])) {
        uStart = vb[offset + bc + 1];
      } else {
        uStart = vb[offset + bc - 1] + 1;
      }
      const vStart = uStart - bc;
      let u = uStart;
      let v = vStart;
      while (u < n && v < m && eqFn(a[aEnd - 1 - u], b[bEnd - 1 - v])) {
        u++;
        v++;
      }
      vb[offset + bc] = u;

      if (!odd) {
        const fk = delta - bc;
        if (
          fk >= -d && fk <= d &&
          uStart >= 0 && vStart >= 0 && u <= n && v <= m &&
          vf[offset + fk] + u >= n
        ) {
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

function fallbackSequenceDiff(a, b, eqFn) {
  const ops = [];
  let ai = 0;
  let bi = 0;
  while (ai < a.length && bi < b.length) {
    if (eqFn(a[ai], b[bi])) {
      ops.push({ type: 'equal', aIndex: ai, bIndex: bi });
      ai++;
      bi++;
    } else {
      let foundA = -1;
      let foundB = -1;
      for (let look = 1; look <= 40 && (ai + look < a.length || bi + look < b.length); look++) {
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

function appendFallbackRange(a, aStart, aEnd, b, bStart, bEnd, eqFn, out) {
  const subA = a.slice(aStart, aEnd);
  const subB = b.slice(bStart, bEnd);
  const fb = fallbackSequenceDiff(subA, subB, eqFn);
  for (let f = 0; f < fb.length; f++) {
    const op = fb[f];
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
  let suffixCount = 0;
  while (aStart < aEnd && bStart < bEnd && eqFn(a[aEnd - 1], b[bEnd - 1])) {
    aEnd--;
    bEnd--;
    suffixCount++;
  }

  const n = aEnd - aStart;
  const m = bEnd - bStart;
  if (n === 0) {
    for (let j = bStart; j < bEnd; j++) {
      out.push({ type: 'insert', aIndex: -1, bIndex: j });
    }
  } else if (m === 0) {
    for (let i = aStart; i < aEnd; i++) {
      out.push({ type: 'delete', aIndex: i, bIndex: -1 });
    }
  } else {
    const snake = findMiddleSnake(a, aStart, aEnd, b, bStart, bEnd, eqFn, vf, vb, maxHalf, budget);
    if (!snake || (snake.xStart === n && snake.yStart === m) || (snake.xEnd === 0 && snake.yEnd === 0)) {
      appendFallbackRange(a, aStart, aEnd, b, bStart, bEnd, eqFn, out);
    } else {
      myersDivide(a, aStart, aStart + snake.xStart, b, bStart, bStart + snake.yStart, eqFn, vf, vb, maxHalf, budget, out);
      for (let s = 0; s < snake.xEnd - snake.xStart; s++) {
        out.push({ type: 'equal', aIndex: aStart + snake.xStart + s, bIndex: bStart + snake.yStart + s });
      }
      myersDivide(a, aStart + snake.xEnd, aEnd, b, bStart + snake.yEnd, bEnd, eqFn, vf, vb, maxHalf, budget, out);
    }
  }

  for (let k = 0; k < suffixCount; k++) {
    out.push({ type: 'equal', aIndex: aEnd + k, bIndex: bEnd + k });
  }
}

function canonicalizeEditOrder(edits) {
  if (!edits || edits.length < 2) return edits;
  const res = [];
  let i = 0;
  while (i < edits.length) {
    if (edits[i].type === 'equal') {
      res.push(edits[i++]);
      continue;
    }
    const dels = [];
    const inss = [];
    while (i < edits.length && edits[i].type !== 'equal') {
      if (edits[i].type === 'delete') dels.push(edits[i]);
      else inss.push(edits[i]);
      i++;
    }
    for (let d = 0; d < dels.length; d++) res.push(dels[d]);
    for (let ins = 0; ins < inss.length; ins++) res.push(inss[ins]);
  }
  return res;
}

function myersRaw(a, b, eqFn) {
  const n = a.length;
  const m = b.length;
  if (n === 0 && m === 0) return [];

  const out = [];
  let prefix = 0;
  while (prefix < n && prefix < m && eqFn(a[prefix], b[prefix])) {
    out.push({ type: 'equal', aIndex: prefix, bIndex: prefix });
    prefix++;
  }

  let aEnd = n;
  let bEnd = m;
  let suffixCount = 0;
  while (aEnd > prefix && bEnd > prefix && eqFn(a[aEnd - 1], b[bEnd - 1])) {
    aEnd--;
    bEnd--;
    suffixCount++;
  }

  const remA = aEnd - prefix;
  const remB = bEnd - prefix;
  if (remA === 0) {
    for (let j = prefix; j < bEnd; j++) {
      out.push({ type: 'insert', aIndex: -1, bIndex: j });
    }
  } else if (remB === 0) {
    for (let i = prefix; i < aEnd; i++) {
      out.push({ type: 'delete', aIndex: i, bIndex: -1 });
    }
  } else {
    const maxHalf = Math.min(Math.ceil((remA + remB) / 2), MAX_D);
    const bufLen = 2 * maxHalf + 3;
    const vf = new Int32Array(bufLen);
    const vb = new Int32Array(bufLen);
    myersDivide(a, prefix, aEnd, b, prefix, bEnd, eqFn, vf, vb, maxHalf, { steps: 0 }, out);
  }

  for (let k = 0; k < suffixCount; k++) {
    out.push({ type: 'equal', aIndex: aEnd + k, bIndex: bEnd + k });
  }
  return canonicalizeEditOrder(out);
}

function findUniqueLineAnchors(a, b) {
  const countA = Object.create(null);
  const posA = Object.create(null);
  for (let i = 0; i < a.length; i++) {
    const lineA = a[i];
    if (!lineA.trim()) continue;
    countA[lineA] = (countA[lineA] || 0) + 1;
    posA[lineA] = i;
  }
  const countB = Object.create(null);
  const posB = Object.create(null);
  for (let j = 0; j < b.length; j++) {
    const lineB = b[j];
    if (!lineB.trim()) continue;
    countB[lineB] = (countB[lineB] || 0) + 1;
    posB[lineB] = j;
  }
  const candidates = [];
  for (let k = 0; k < a.length; k++) {
    const lk = a[k];
    if (countA[lk] === 1 && countB[lk] === 1) {
      candidates.push({ aIndex: posA[lk], bIndex: posB[lk] });
    }
  }
  if (candidates.length === 0) return [];

  const tails = [];
  const prev = new Int32Array(candidates.length);
  prev.fill(-1);
  for (let c = 0; c < candidates.length; c++) {
    const bVal = candidates[c].bIndex;
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (candidates[tails[mid]].bIndex < bVal) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prev[c] = tails[lo - 1];
    tails[lo] = c;
  }
  const lis = [];
  let cur = tails[tails.length - 1];
  while (cur !== -1) {
    lis.push(candidates[cur]);
    cur = prev[cur];
  }
  lis.reverse();
  return lis;
}

function patienceDiffRaw(a, b) {
  const anchors = findUniqueLineAnchors(a, b);
  if (anchors.length === 0) {
    return myersRaw(a, b, (x, y) => x === y);
  }
  const edits = [];
  let prevA = 0;
  let prevB = 0;
  for (let k = 0; k <= anchors.length; k++) {
    const endA = k < anchors.length ? anchors[k].aIndex : a.length;
    const endB = k < anchors.length ? anchors[k].bIndex : b.length;
    if (prevA < endA || prevB < endB) {
      const subA = a.slice(prevA, endA);
      const subB = b.slice(prevB, endB);
      const subEdits = myersRaw(subA, subB, (x, y) => x === y);
      for (let s = 0; s < subEdits.length; s++) {
        const se = subEdits[s];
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
  const out = [];
  let i = 0;
  while (i < ops.length) {
    if (ops[i].type === 'equal') {
      out.push(ops[i]);
      i++;
      continue;
    }
    const spanStart = i;
    let spanEnd = i;
    while (spanEnd < ops.length) {
      while (spanEnd < ops.length && ops[spanEnd].type !== 'equal') spanEnd++;
      const eqStart = spanEnd;
      let eqEnd = eqStart;
      while (eqEnd < ops.length && ops[eqEnd].type === 'equal' && ops[eqEnd].text.trim() === '') {
        eqEnd++;
      }
      const blankLen = eqEnd - eqStart;
      if (blankLen > 0 && blankLen <= 3 && eqEnd < ops.length && ops[eqEnd].type !== 'equal') {
        spanEnd = eqEnd;
      } else {
        break;
      }
    }

    let hasBridge = false;
    for (let k = spanStart; k < spanEnd; k++) {
      if (ops[k].type === 'equal') { hasBridge = true; break; }
    }
    if (!hasBridge) {
      while (i < spanEnd) { out.push(ops[i]); i++; }
    } else {
      const delPart = [];
      const insPart = [];
      for (let m = spanStart; m < spanEnd; m++) {
        const op = ops[m];
        if (op.type === 'delete') {
          delPart.push(op);
        } else if (op.type === 'insert') {
          insPart.push(op);
        } else {
          delPart.push({ type: 'delete', oldLine: op.oldLine, newLine: null, text: op.text });
          insPart.push({ type: 'insert', oldLine: null, newLine: op.newLine, text: op.text });
        }
      }
      for (let d = 0; d < delPart.length; d++) out.push(delPart[d]);
      for (let n = 0; n < insPart.length; n++) out.push(insPart[n]);
      i = spanEnd;
    }
  }
  return out;
}

function tokenizeWords(line) {
  if (!line) return [];
  const matches = String(line).match(/(\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_])/gu);
  return matches || [String(line)];
}

function wordDiff(oldLine, newLine) {
  const perfT0 = PerfLogger.isEnabled() ? PerfLogger.now() : 0;
  const a = tokenizeWords(oldLine);
  const b = tokenizeWords(newLine);
  if (a.length === 0 && b.length === 0) {
    if (perfT0) PerfLogger.addAccum('diffEngine.wordDiff', PerfLogger.now() - perfT0);
    return { oldParts: [], newParts: [], similarity: 1 };
  }
  if (a.length === 0 || b.length === 0) {
    if (perfT0) PerfLogger.addAccum('diffEngine.wordDiff', PerfLogger.now() - perfT0);
    return {
      oldParts: a.length ? [{ text: oldLine, changed: true }] : [],
      newParts: b.length ? [{ text: newLine, changed: true }] : [],
      similarity: 0
    };
  }
  const edits = myersRaw(a, b, (x, y) => x === y);
  const oldParts = [];
  const newParts = [];
  let eqChars = 0;
  let changedChars = 0;

  function pushPart(arr, text, changed) {
    if (!text) return;
    if (arr.length && arr[arr.length - 1].changed === changed) {
      arr[arr.length - 1].text += text;
    } else {
      arr.push({ text, changed });
    }
  }

  for (let i = 0; i < edits.length; i++) {
    const ed = edits[i];
    if (ed.type === 'equal') {
      const tok = a[ed.aIndex];
      pushPart(oldParts, tok, false);
      pushPart(newParts, tok, false);
      if (tok.trim()) eqChars += tok.length;
    } else if (ed.type === 'delete') {
      const dt = a[ed.aIndex];
      pushPart(oldParts, dt, true);
      if (dt.trim()) changedChars += dt.length;
    } else {
      const it = b[ed.bIndex];
      pushPart(newParts, it, true);
      if (it.trim()) changedChars += it.length;
    }
  }
  const denom = 2 * eqChars + changedChars;
  const similarity = denom === 0 ? (oldLine === newLine ? 1 : 0.5) : (2 * eqChars) / denom;
  if (perfT0) PerfLogger.addAccum('diffEngine.wordDiff', PerfLogger.now() - perfT0);
  return { oldParts, newParts, similarity };
}

function matchDeleteInsertBlock(dels, inss, minSim) {
  const perfT0 = PerfLogger.isEnabled() ? PerfLogger.now() : 0;
  const threshold = typeof minSim === 'number' ? minSim : 0.40;
  const nD = dels.length;
  const nI = inss.length;
  if (nD === 0 || nI === 0) return [];
  if (nD * nI > 25000) {
    const greedy = [];
    const pCount = Math.min(nD, nI);
    for (let p = 0; p < pCount; p++) {
      const gwd = wordDiff(dels[p].text, inss[p].text);
      if (dels[p].text.trim() && inss[p].text.trim() && gwd.similarity >= threshold) {
        greedy.push({ dIdx: p, iIdx: p, wd: gwd });
      }
    }
    if (perfT0) PerfLogger.addAccum('diffEngine.matchDeleteInsertBlock', PerfLogger.now() - perfT0);
    return greedy;
  }

  const scores = [];
  const wdCache = [];
  for (let r = 0; r < nD; r++) {
    scores[r] = new Float64Array(nI);
    wdCache[r] = new Array(nI);
    const dBlank = !dels[r].text.trim();
    for (let c = 0; c < nI; c++) {
      const iBlank = !inss[c].text.trim();
      if (dBlank && iBlank) {
        scores[r][c] = 0.01;
      } else if (!dBlank && !iBlank) {
        const wd = wordDiff(dels[r].text, inss[c].text);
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

  const dp = [];
  for (let dr = 0; dr <= nD; dr++) dp[dr] = new Float64Array(nI + 1);
  for (let rr = nD - 1; rr >= 0; rr--) {
    for (let cc = nI - 1; cc >= 0; cc--) {
      let best = Math.max(dp[rr + 1][cc], dp[rr][cc + 1]);
      if (scores[rr][cc] > 0) {
        const cand = scores[rr][cc] + dp[rr + 1][cc + 1];
        if (cand > best) best = cand;
      }
      dp[rr][cc] = best;
    }
  }

  const pairs = [];
  let pr = 0;
  let pc = 0;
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
  if (perfT0) PerfLogger.addAccum('diffEngine.matchDeleteInsertBlock', PerfLogger.now() - perfT0);
  return pairs;
}

function splitMergedBlankEquals(ops, ignoreWs) {
  const out = [];
  let i = 0;
  while (i < ops.length) {
    if (ops[i].type !== 'delete') {
      out.push(ops[i]);
      i++;
      continue;
    }
    const dels = [];
    const inss = [];
    while (i < ops.length && ops[i].type === 'delete') { dels.push(ops[i]); i++; }
    while (i < ops.length && ops[i].type === 'insert') { inss.push(ops[i]); i++; }
    if (dels.length === 0 || inss.length === 0) {
      for (let a = 0; a < dels.length; a++) out.push(dels[a]);
      for (let b = 0; b < inss.length; b++) out.push(inss[b]);
      continue;
    }

    let hasDelBlank = false;
    for (let db = 0; db < dels.length; db++) {
      if (!dels[db].text.trim()) { hasDelBlank = true; break; }
    }
    let hasInsBlank = false;
    if (hasDelBlank) {
      for (let ib = 0; ib < inss.length; ib++) {
        if (!inss[ib].text.trim()) { hasInsBlank = true; break; }
      }
    }
    if (!hasDelBlank || !hasInsBlank) {
      for (let a0 = 0; a0 < dels.length; a0++) out.push(dels[a0]);
      for (let b0 = 0; b0 < inss.length; b0++) out.push(inss[b0]);
      continue;
    }

    const pairs = matchDeleteInsertBlock(dels, inss, 0.40);
    const blankPairs = [];
    for (let p = 0; p < pairs.length; p++) {
      const dOp = dels[pairs[p].dIdx];
      const iOp = inss[pairs[p].iIdx];
      if (!dOp.text.trim() && !iOp.text.trim() && (ignoreWs || dOp.text === iOp.text)) {
        blankPairs.push(pairs[p]);
      }
    }
    if (blankPairs.length === 0) {
      for (let a2 = 0; a2 < dels.length; a2++) out.push(dels[a2]);
      for (let b2 = 0; b2 < inss.length; b2++) out.push(inss[b2]);
      continue;
    }

    let dc = 0;
    let ic = 0;
    for (let k = 0; k <= blankPairs.length; k++) {
      const dStop = k < blankPairs.length ? blankPairs[k].dIdx : dels.length;
      const iStop = k < blankPairs.length ? blankPairs[k].iIdx : inss.length;
      while (dc < dStop) out.push(dels[dc++]);
      while (ic < iStop) out.push(inss[ic++]);
      if (k < blankPairs.length) {
        const eqDel = dels[dc++];
        const eqIns = inss[ic++];
        out.push({ type: 'equal', oldLine: eqDel.oldLine, newLine: eqIns.newLine, text: eqIns.text });
      }
    }
  }
  return out;
}

function diffLines(oldText, newText, options) {
  const opts = options || {};
  const ignoreWs = !!opts.ignoreWhitespace;
  const oldLines = splitLines(oldText);
  const newLines = splitLines(newText);

  const cmpOld = ignoreWs ? oldLines.map(normWhitespace) : oldLines;
  const cmpNew = ignoreWs ? newLines.map(normWhitespace) : newLines;

  let prefix = 0;
  while (prefix < cmpOld.length && prefix < cmpNew.length && cmpOld[prefix] === cmpNew[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < cmpOld.length - prefix &&
    suffix < cmpNew.length - prefix &&
    cmpOld[cmpOld.length - 1 - suffix] === cmpNew[cmpNew.length - 1 - suffix]
  ) {
    suffix++;
  }

  const result = [];
  for (let p = 0; p < prefix; p++) {
    result.push({ type: 'equal', oldLine: p + 1, newLine: p + 1, text: newLines[p] });
  }

  const midOld = cmpOld.slice(prefix, cmpOld.length - suffix);
  const midNew = cmpNew.slice(prefix, cmpNew.length - suffix);
  const midEdits = patienceDiffRaw(midOld, midNew);

  for (let i = 0; i < midEdits.length; i++) {
    const ed = midEdits[i];
    if (ed.type === 'equal') {
      const oi = prefix + ed.aIndex;
      const ni = prefix + ed.bIndex;
      result.push({ type: 'equal', oldLine: oi + 1, newLine: ni + 1, text: newLines[ni] });
    } else if (ed.type === 'delete') {
      const doi = prefix + ed.aIndex;
      result.push({ type: 'delete', oldLine: doi + 1, newLine: null, text: oldLines[doi] });
    } else {
      const dni = prefix + ed.bIndex;
      result.push({ type: 'insert', oldLine: null, newLine: dni + 1, text: newLines[dni] });
    }
  }

  const oldBase = oldLines.length - suffix;
  const newBase = newLines.length - suffix;
  for (let s = 0; s < suffix; s++) {
    result.push({
      type: 'equal',
      oldLine: oldBase + s + 1,
      newLine: newBase + s + 1,
      text: newLines[newBase + s]
    });
  }

  return splitMergedBlankEquals(mergeBlankBridgeOps(result), ignoreWs);
}

function annotateWordDiffs(ops) {
  const out = ops.map((op) => Object.assign({}, op));
  let i = 0;
  while (i < out.length) {
    if (out[i].type !== 'delete') {
      i++;
      continue;
    }
    const delStart = i;
    while (i < out.length && out[i].type === 'delete') i++;
    const insStart = i;
    while (i < out.length && out[i].type === 'insert') i++;
    const insEnd = i;

    const dels = out.slice(delStart, insStart);
    const inss = out.slice(insStart, insEnd);
    const pairs = matchDeleteInsertBlock(dels, inss, 0.40);
    for (let p = 0; p < pairs.length; p++) {
      const pair = pairs[p];
      if (pair.wd) {
        out[delStart + pair.dIdx].wordParts = pair.wd.oldParts;
        out[insStart + pair.iIdx].wordParts = pair.wd.newParts;
      }
    }
  }
  return out;
}

function buildHunks(ops, contextLines) {
  const ctx = typeof contextLines === 'number' ? contextLines : 3;
  const changeIndices = [];
  for (let i = 0; i < ops.length; i++) {
    if (ops[i].type !== 'equal') changeIndices.push(i);
  }
  if (changeIndices.length === 0) {
    return ops.length > 0 ? [{ type: 'collapsed', id: 'hunk_0', count: ops.length, ops: ops.slice() }] : [];
  }

  const keep = new Uint8Array(ops.length);
  for (let c = 0; c < changeIndices.length; c++) {
    const idx = changeIndices[c];
    const from = Math.max(0, idx - ctx);
    const to = Math.min(ops.length - 1, idx + ctx);
    for (let k = from; k <= to; k++) keep[k] = 1;
  }

  const items = [];
  let j = 0;
  let hunkCounter = 0;
  while (j < ops.length) {
    if (keep[j]) {
      items.push({ type: 'op', op: ops[j] });
      j++;
    } else {
      const collapsedOps = [];
      while (j < ops.length && !keep[j]) {
        collapsedOps.push(ops[j]);
        j++;
      }
      if (collapsedOps.length <= 2) {
        for (let x = 0; x < collapsedOps.length; x++) {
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
  const rows = [];
  let i = 0;
  while (i < ops.length) {
    const op = ops[i];
    if (op.type === 'equal') {
      rows.push({ left: op, right: op });
      i++;
    } else if (op.type === 'delete') {
      const dels = [];
      const inss = [];
      while (i < ops.length && ops[i].type === 'delete') { dels.push(ops[i]); i++; }
      while (i < ops.length && ops[i].type === 'insert') { inss.push(ops[i]); i++; }

      const pairs = matchDeleteInsertBlock(dels, inss, 0.40);
      let dc = 0;
      let ic = 0;
      for (let p = 0; p <= pairs.length; p++) {
        const dStop = p < pairs.length ? pairs[p].dIdx : dels.length;
        const iStop = p < pairs.length ? pairs[p].iIdx : inss.length;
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
  const ctx = typeof contextLines === 'number' ? contextLines : 3;
  const changeIndices = [];
  for (let i = 0; i < splitRows.length; i++) {
    const r = splitRows[i];
    const isEq = r.left && r.right && r.left.type === 'equal' && r.right.type === 'equal';
    if (!isEq) changeIndices.push(i);
  }
  if (changeIndices.length === 0) {
    return splitRows.length > 0 ? [{ type: 'collapsed', id: 'shunk_0', count: splitRows.length, rows: splitRows.slice() }] : [];
  }

  const keep = new Uint8Array(splitRows.length);
  for (let c = 0; c < changeIndices.length; c++) {
    const idx = changeIndices[c];
    const from = Math.max(0, idx - ctx);
    const to = Math.min(splitRows.length - 1, idx + ctx);
    for (let k = from; k <= to; k++) keep[k] = 1;
  }

  const items = [];
  let j = 0;
  let hunkCounter = 0;
  while (j < splitRows.length) {
    if (keep[j]) {
      items.push({ type: 'row', row: splitRows[j] });
      j++;
    } else {
      const collapsedRows = [];
      while (j < splitRows.length && !keep[j]) {
        collapsedRows.push(splitRows[j]);
        j++;
      }
      if (collapsedRows.length <= 2) {
        for (let x = 0; x < collapsedRows.length; x++) {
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

function exportUnifiedDiff(file, options) {
  if (!file) return '';
  const opts = options || {};
  const ctx = typeof opts.contextLines === 'number' ? opts.contextLines : 3;
  const ops = file.ops || diffLines(file.oldText || '', file.newText || '');
  const hasChanges = ops.some((op) => op.type !== 'equal');
  if (!hasChanges) return '';

  const hunks = buildHunks(ops, ctx);
  const oldLabel = file.status === 'added' ? '/dev/null' : `a/${file.oldPath || file.path}`;
  const newLabel = file.status === 'deleted' ? '/dev/null' : `b/${file.path}`;
  const out = [`--- ${oldLabel}`, `+++ ${newLabel}`];

  function emitHunk(hunkOps) {
    if (!hunkOps || hunkOps.length === 0) return;
    let oldCount = 0;
    let newCount = 0;
    let oldStart = null;
    let newStart = null;
    for (let i = 0; i < hunkOps.length; i++) {
      const op = hunkOps[i];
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
    out.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
    for (let j = 0; j < hunkOps.length; j++) {
      const item = hunkOps[j];
      const prefix = item.type === 'delete' ? '-' : (item.type === 'insert' ? '+' : ' ');
      out.push(prefix + item.text);
    }
  }

  let cur = [];
  for (let k = 0; k < hunks.length; k++) {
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

export const DiffEngine = {
  normalizeLineEndings,
  splitLines,
  diffLines,
  tokenizeWords,
  wordDiff,
  annotateWordDiffs,
  buildHunks,
  buildSplitRows,
  buildSplitHunks,
  exportUnifiedDiff,
  matchDeleteInsertBlock,
  _myersRaw: myersRaw
};
