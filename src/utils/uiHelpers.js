/* ========================================================================
 * SHARED UI HELPERS (Downloads, Thread Keys, Block Comment Mapping)
 * ======================================================================== */

export function downloadTextFile(filename, content, mime) {
  const blob = new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function threadKeyForTarget(filePath, target) {
  if (!target || target.scope === 'file') return `file:${filePath}`;
  if (target.scope === 'block') return `blk:${filePath}:${target.blockIndex}`;
  return `line:${filePath}:${target.side || 'after'}:${target.lineNumber}`;
}

export function isSameTarget(a, b) {
  if (!a || !b || a.scope !== b.scope) return false;
  if (a.scope === 'file') return true;
  if (a.scope === 'block') return a.blockIndex === b.blockIndex;
  return a.side === b.side && a.lineNumber === b.lineNumber;
}

export function commentsForLine(fileComments, side, lineNumber) {
  if (!lineNumber) return [];
  return (fileComments || []).filter((c) => {
    if (c.scope === 'file') return false;
    if (c.lineNumber !== lineNumber) return false;
    if (c.side && side && c.side !== side) return false;
    return true;
  });
}

export function commentsForUnifiedOp(fileComments, op) {
  if (op.type === 'delete') return commentsForLine(fileComments, 'before', op.oldLine);
  if (op.type === 'insert') return commentsForLine(fileComments, 'after', op.newLine);
  const seen = Object.create(null);
  const res = [];
  commentsForLine(fileComments, 'before', op.oldLine)
    .concat(commentsForLine(fileComments, 'after', op.newLine))
    .forEach((c) => {
      if (!seen[c.id]) {
        seen[c.id] = true;
        res.push(c);
      }
    });
  return res;
}

export function mapCommentsToBlocks(blocks, fileComments) {
  const byBlk = Object.create(null);
  for (let bi = 0; bi < blocks.length; bi++) {
    byBlk[blocks[bi].blockIndex] = [];
  }

  const nonFile = (fileComments || []).filter((c) => c.scope !== 'file' && c._relocStatus !== 'outdated');
  for (let i = 0; i < nonFile.length; i++) {
    const c = nonFile[i];
    let matchedIdx = -1;
    if (c.lineNumber) {
      for (let j = 0; j < blocks.length; j++) {
        const b = blocks[j];
        if (b.status === 'deleted' && c.side === 'after') continue;
        if (b.status === 'added' && c.side === 'before') continue;
        if (c.lineNumber >= b.startLine && c.lineNumber <= b.endLine) {
          matchedIdx = b.blockIndex;
          break;
        }
      }
      if (matchedIdx === -1 && blocks.length > 0) {
        let best = blocks[0].blockIndex;
        for (let k = 0; k < blocks.length; k++) {
          const bk = blocks[k];
          if (bk.status === 'deleted' && c.side === 'after') continue;
          if (bk.status === 'added' && c.side === 'before') continue;
          if (bk.startLine <= c.lineNumber) best = bk.blockIndex;
        }
        matchedIdx = best;
      }
    } else if (c.scope === 'block' && c.blockIndex != null && byBlk[c.blockIndex]) {
      matchedIdx = c.blockIndex;
    }
    if (matchedIdx !== -1 && byBlk[matchedIdx]) {
      byBlk[matchedIdx].push(c);
    }
  }
  return byBlk;
}

export function formatShortDate(isoStr) {
  if (!isoStr) return '';
  return String(isoStr).slice(0, 10);
}
