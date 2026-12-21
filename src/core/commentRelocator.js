/* ========================================================================
 * COMMENT RELOCATOR (Multi-Iteration Anchor Resolver)
 * ======================================================================== */

import { DiffEngine } from './diffEngine.js';

function splitLinesRaw(text) {
  const norm = DiffEngine.normalizeLineEndings(text || '');
  if (norm === '') return [];
  const lines = norm.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

function computeSectionHeadings(lines) {
  const headings = new Array(lines.length);
  let current = '';
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(#{1,6}\s+.+)$/);
    if (m) current = m[1].trim();
    headings[i] = current;
  }
  return headings;
}

function captureAnchor(file, side, lineNumber, quote) {
  if (!file || !lineNumber) return null;
  const text = side === 'before' ? file.oldText : file.newText;
  const lines = splitLinesRaw(text);
  if (lineNumber < 1 || lineNumber > lines.length) return null;
  const headings = computeSectionHeadings(lines);
  const idx = lineNumber - 1;
  const anchor = {
    lineNumber,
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
  const qTrim = String(quote.exact).trim();
  if (qTrim.length < 2) return null;
  const qLower = qTrim.toLowerCase();
  const prefixLower = String(quote.prefix || '').trim().toLowerCase();
  const suffixLower = String(quote.suffix || '').trim().toLowerCase();

  let bestLn = -1;
  let bestScore = -1;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const plain = stripMdInline(raw);
    const rawLow = raw.toLowerCase();
    const plainLow = plain.toLowerCase();
    let idx = rawLow.indexOf(qLower);
    if (idx === -1) idx = plainLow.indexOf(qLower);
    if (idx === -1) continue;

    let score = 1;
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
  const targetTrim = String(anchor.exactText || '').trim();
  const origLn = anchor.lineNumber;

  if (!targetTrim) {
    if (origLn && origLn >= 1 && origLn <= lines.length && !lines[origLn - 1].trim()) {
      const bPrevOk = !anchor.contextBefore || (origLn > 1 && lines[origLn - 2].trim() === anchor.contextBefore.trim());
      const bNextOk = !anchor.contextAfter || (origLn < lines.length && lines[origLn].trim() === anchor.contextAfter.trim());
      if (bPrevOk || bNextOk) return { lineNumber: origLn, level: 'exact', confidence: 1 };
    }
    if (anchor.contextBefore || anchor.contextAfter) {
      let bestBlank = -1;
      let bestBlankScore = -1;
      for (let bi = 0; bi < lines.length; bi++) {
        if (lines[bi].trim()) continue;
        let bs = 0;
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

  if (origLn && origLn >= 1 && origLn <= lines.length && lines[origLn - 1].trim() === targetTrim) {
    return { lineNumber: origLn, level: 'exact', confidence: 1 };
  }

  const exactMatches = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() === targetTrim) {
      let sc = 0;
      if (anchor.contextBefore && i > 0 && lines[i - 1].trim() === anchor.contextBefore.trim()) sc += 2;
      if (anchor.contextAfter && i + 1 < lines.length && lines[i + 1].trim() === anchor.contextAfter.trim()) sc += 2;
      if (anchor.sectionHeading && headings[i] === anchor.sectionHeading) sc += 1;
      if (origLn) sc -= Math.abs(i + 1 - origLn) * 0.0001;
      exactMatches.push({ lineNumber: i + 1, score: sc });
    }
  }
  if (exactMatches.length > 0) {
    exactMatches.sort((a, b) => b.score - a.score);
    return { lineNumber: exactMatches[0].lineNumber, level: 'relocated', confidence: 0.95 };
  }

  if (targetTrim.length >= 4) {
    let bestLn = -1;
    let bestSim = 0;
    let bestRawSim = 0;
    for (let j = 0; j < lines.length; j++) {
      const candTrim = lines[j].trim();
      if (!candTrim) continue;
      const wd = DiffEngine.wordDiff(targetTrim, candTrim);
      if (wd.similarity < 0.50) continue;
      let score = wd.similarity;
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
  let i = 0;
  while (i < ops.length) {
    const op = ops[i];
    if (op.type === 'equal') {
      if (op.oldLine === oldLineNum) {
        return { side: 'after', lineNumber: op.newLine, status: 'relocated', note: `Proyectado desde L${oldLineNum}` };
      }
      i++;
    } else if (op.type === 'delete') {
      const dels = [];
      const inss = [];
      let targetDelIdx = -1;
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
          const pairs = DiffEngine.matchDeleteInsertBlock(dels, inss, 0.30);
          const matched = pairs.find((p) => p.dIdx === targetDelIdx);
          if (matched) {
            return {
              side: 'after',
              lineNumber: inss[matched.iIdx].newLine,
              status: 'projected',
              note: `Proyectado desde versión anterior (L${oldLineNum})`
            };
          }
          const usedIns = new Set();
          pairs.forEach((p) => { usedIns.add(p.iIdx); });
          let bestUnmatched = null;
          let bestDist = Infinity;
          for (let ui = 0; ui < inss.length; ui++) {
            if (!usedIns.has(ui) && inss[ui].text.trim()) {
              const candNewLn = inss[ui].newLine;
              if (anchor && anchor.sectionHeading && newHeadings && newHeadings[candNewLn - 1] !== anchor.sectionHeading) {
                continue;
              }
              const dist = Math.abs(ui - targetDelIdx);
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
              note: `Proyectado desde versión anterior (L${oldLineNum})`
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
  const target = sectionHeading.trim();
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() === target) return i + 1;
  }
  let bestLn = -1;
  let bestSim = 0;
  for (let j = 0; j < lines.length; j++) {
    if (!/^#{1,6}\s+/.test(lines[j])) continue;
    const sim = DiffEngine.wordDiff(target, lines[j].trim()).similarity;
    if (sim >= 0.65 && sim > bestSim) {
      bestSim = sim;
      bestLn = j + 1;
    }
  }
  return bestLn !== -1 ? bestLn : null;
}

function relocateCommentForFile(comment, file) {
  const co = comment && comment.carryOver && typeof comment.carryOver === 'object' ? comment.carryOver : null;
  if (!comment || comment.scope === 'file' || !comment.lineNumber || !file) {
    return {
      side: comment ? comment.side : null,
      lineNumber: comment ? comment.lineNumber : null,
      status: co && co.status === 'outdated' ? 'outdated' : 'exact',
      note: (co && co.note) || ''
    };
  }

  if (co && co.status === 'on_deleted' && (!file.oldText || !String(file.oldText).trim())) {
    return {
      side: null,
      lineNumber: null,
      status: 'outdated',
      note: co.note || 'Línea eliminada en esta iteración'
    };
  }

  const withCarryOverHint = (res) => {
    if (
      co &&
      res.status === 'exact' &&
      (co.status === 'fuzzy' || co.status === 'projected' || co.status === 'on_deleted' || co.status === 'section_fallback' || co.status === 'relocated')
    ) {
      return { ...res, status: co.status, note: co.note || res.note };
    }
    return res;
  };

  const anchor = comment.anchor || {
    lineNumber: comment.lineNumber,
    side: comment.side || 'after',
    exactText: comment.excerpt || '',
    contextBefore: '',
    contextAfter: '',
    sectionHeading: ''
  };

  const oldLines = splitLinesRaw(file.oldText);
  const newLines = splitLinesRaw(file.newText);
  const oldHeadings = computeSectionHeadings(oldLines);
  const newHeadings = computeSectionHeadings(newLines);

  if (anchor.side === 'before' && anchor.lineNumber >= 1 && anchor.lineNumber <= oldLines.length) {
    const oldExactSame = anchor.exactText.trim()
      ? oldLines[anchor.lineNumber - 1].trim() === anchor.exactText.trim()
      : !oldLines[anchor.lineNumber - 1].trim();
    if (oldExactSame) {
      return { side: 'before', lineNumber: anchor.lineNumber, status: 'exact', note: '' };
    }
  }

  const newHit = findBestLine(newLines, newHeadings, anchor);
  if (newHit) {
    if (newHit.level === 'exact') {
      return withCarryOverHint({
        side: 'after',
        lineNumber: newHit.lineNumber,
        status: anchor.side === 'after' ? 'exact' : 'relocated',
        note: anchor.side === 'after' ? '' : 'Reubicado en la nueva versión'
      });
    }
    if (newHit.level === 'relocated') {
      return {
        side: 'after',
        lineNumber: newHit.lineNumber,
        status: 'relocated',
        note: `Movido de L${anchor.lineNumber} a L${newHit.lineNumber}`
      };
    }
    return {
      side: 'after',
      lineNumber: newHit.lineNumber,
      status: 'fuzzy',
      note: `Texto editado (original L${anchor.lineNumber})`
    };
  }

  if (anchor.quote && anchor.quote.exact) {
    const qHit = findLineByQuote(newLines, newHeadings, anchor.quote, anchor.sectionHeading);
    if (qHit) {
      return {
        side: 'after',
        lineNumber: qHit.lineNumber,
        status: 'relocated',
        note: `Cita reubicada (antes L${anchor.lineNumber})`
      };
    }
  }

  const oldHit = findBestLine(oldLines, oldHeadings, anchor);
  if (oldHit) {
    const projected = projectOldLineThroughOps(oldHit.lineNumber, file.ops, anchor, newHeadings);
    if (projected) return projected;
    return {
      side: 'before',
      lineNumber: oldHit.lineNumber,
      status: 'on_deleted',
      note: `Solo encontrado en versión anterior (L${oldHit.lineNumber})`
    };
  }

  const secLn = findHeadingFallback(newLines, anchor.sectionHeading);
  if (secLn) {
    return {
      side: 'after',
      lineNumber: secLn,
      status: 'section_fallback',
      note: `Párrafo modificado · anclado a "${anchor.sectionHeading}"`
    };
  }

  return {
    side: null,
    lineNumber: null,
    status: 'outdated',
    note: `Desactualizado (original: L${anchor.lineNumber})`
  };
}

function relocateCommentsForFile(comments, file) {
  const map = Object.create(null);
  const list = comments || [];
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (!c.parentId) {
      map[c.id] = relocateCommentForFile(c, file);
    }
  }
  return map;
}

export const CommentRelocator = {
  captureAnchor,
  relocateCommentForFile,
  relocateCommentsForFile
};
