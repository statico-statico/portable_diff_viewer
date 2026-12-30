import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MarkdownVisualDiff } from '../core/markdownVisualDiff.js';
import { isSameTarget, mapCommentsToBlocks, threadKeyForTarget } from '../utils/uiHelpers.js';
import { PerfLogger } from '../utils/perfLogger.js';
import CommentThread, { BubbleButton } from './CommentThread.jsx';

function collectSelectableTextNodes(rootEl, skipDel) {
  const list = [];
  function walk(node, insideDel, insideMark) {
    if (!node) return;
    if (node.nodeType === 3) {
      if (!insideDel && !insideMark && node.nodeValue) {
        list.push(node);
      }
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = node.tagName;
    const nextDel = insideDel || tag === 'DEL';
    const nextMark = insideMark || (tag === 'MARK' && node.classList && node.classList.contains('comment-quote-mark'));
    if (skipDel && nextDel) return;
    for (let ch = node.firstChild; ch; ch = ch.nextSibling) {
      walk(ch, nextDel, nextMark);
    }
  }
  walk(rootEl, false, false);
  return list;
}

function VisualBlock({
  file,
  blk,
  cleanMode,
  blkComments,
  expanded,
  openComposer,
  relocMap,
  commentActions,
  onToggleThread,
  onOpenComposer,
  onExpandThread,
  onImageClick
}) {
  const contentRef = useRef(null);
  const statusTag = { equal: '', modified: 'Modificado', added: 'Añadido', deleted: 'Eliminado' };
  const renderedHtml = cleanMode ? (blk.cleanHtml != null ? blk.cleanHtml : blk.html) : blk.html;

  const blkTarget = {
    scope: 'block',
    side: blk.side,
    lineNumber: blk.startLine,
    blockIndex: blk.blockIndex,
    excerpt: blk.excerpt
  };
  const threadKey = threadKeyForTarget(file.path, blkTarget);
  const isComp = isSameTarget(openComposer, blkTarget);

  useEffect(() => {
    const contentEl = contentRef.current;
    if (!contentEl) return;
    const perfT0 = PerfLogger.isEnabled() ? PerfLogger.now() : 0;
    // Reset HTML cleanly before injecting quote marks
    contentEl.innerHTML = renderedHtml;

    const quoted = (blkComments || []).filter((c) => c.anchor && c.anchor.quote && c.anchor.quote.exact);
    if (quoted.length === 0) {
      if (perfT0) PerfLogger.addAccum('visualMarkdown.domReset', PerfLogger.now() - perfT0);
      return;
    }

    const skipDel = blk.status !== 'deleted';
    quoted.forEach((c) => {
      const q = c.anchor.quote;
      const exact = String(q.exact || '').trim();
      if (exact.length < 2) return;

      const nodes = collectSelectableTextNodes(contentEl, skipDel);
      if (nodes.length === 0) return;

      let full = '';
      const spans = [];
      for (let i = 0; i < nodes.length; i++) {
        const txt = nodes[i].nodeValue;
        spans.push({ node: nodes[i], start: full.length, end: full.length + txt.length });
        full += txt;
      }

      const fullLow = full.toLowerCase();
      const exactLow = exact.toLowerCase();
      const prefLow = String(q.prefix || '').toLowerCase();
      const sufLow = String(q.suffix || '').toLowerCase();
      let bestIdx = -1;
      let bestScore = -1;
      let pos = fullLow.indexOf(exactLow);
      while (pos !== -1) {
        let sc = full.slice(pos, pos + exact.length) === exact ? 1 : 0.5;
        if (prefLow && fullLow.slice(Math.max(0, pos - prefLow.length - 8), pos).indexOf(prefLow) !== -1) sc += 2;
        if (sufLow && fullLow.slice(pos + exact.length, pos + exact.length + sufLow.length + 8).indexOf(sufLow) !== -1) sc += 2;
        if (sc > bestScore) {
          bestScore = sc;
          bestIdx = pos;
        }
        pos = fullLow.indexOf(exactLow, pos + 1);
      }
      if (bestIdx === -1) return;

      const mStart = bestIdx;
      const mEnd = bestIdx + exact.length;
      const isRes = commentActions.isCommentResolved(c.id);
      const segments = [];
      for (let s = 0; s < spans.length; s++) {
        const sp = spans[s];
        if (sp.end <= mStart || sp.start >= mEnd) continue;
        segments.push({
          node: sp.node,
          localStart: Math.max(0, mStart - sp.start),
          localEnd: Math.min(sp.node.nodeValue.length, mEnd - sp.start)
        });
      }

      for (let k = segments.length - 1; k >= 0; k--) {
        const seg = segments[k];
        const raw = seg.node.nodeValue;
        const before = raw.slice(0, seg.localStart);
        const mid = raw.slice(seg.localStart, seg.localEnd);
        const after = raw.slice(seg.localEnd);
        if (!mid) continue;
        const frag = document.createDocumentFragment();
        if (before) frag.appendChild(document.createTextNode(before));
        const mk = document.createElement('mark');
        mk.className = `comment-quote-mark${isRes ? ' is-resolved' : ''}`;
        mk.setAttribute('data-comment-id', c.id);
        mk.title = `${c.author || 'Revisor'}: ${c.text || ''}`;
        mk.textContent = mid;
        mk.addEventListener('click', (ev) => {
          ev.stopPropagation();
          onExpandThread(threadKey);
        });
        frag.appendChild(mk);
        if (after) frag.appendChild(document.createTextNode(after));
        if (seg.node.parentNode) {
          seg.node.parentNode.replaceChild(frag, seg.node);
        }
      }
    });
    if (perfT0) PerfLogger.addAccum('visualMarkdown.domReset', PerfLogger.now() - perfT0);
  }, [renderedHtml, blk.status, blkComments, threadKey, commentActions.isCommentResolved, onExpandThread]);

  const cls = `md-block-wrap${!cleanMode && blk.status !== 'equal' ? ` blk-${blk.status} change-anchor` : ''}`;

  return (
    <div
      className={cls}
      data-block-wrap-index={String(blk.blockIndex)}
      data-thread-key={threadKey}
      data-line-ref={`${blk.side === 'before' ? 'b:' : 'a:'}${blk.startLine}`}
      data-line-range={`${blk.startLine}:${blk.endLine}`}
    >
      <div className="md-block-toolbar">
        <span className="blk-tag">
          {!cleanMode && statusTag[blk.status] ? `${statusTag[blk.status]} · L${blk.startLine}` : `L${blk.startLine}`}
        </span>
        <div className="blk-actions-right">
          {blkComments.length > 0 && (
            <BubbleButton
              comments={blkComments}
              isCommentResolved={commentActions.isCommentResolved}
              isOpen={expanded}
              onClick={() => onToggleThread(threadKey)}
            />
          )}
          <button
            type="button"
            className="blk-comment-btn"
            onClick={() => onOpenComposer(blkTarget)}
          >
            💬 Comentar bloque
          </button>
        </div>
      </div>

      <div
        ref={contentRef}
        className="md-block-content"
        data-block-index={String(blk.blockIndex)}
        data-block-side={blk.side}
        data-block-status={blk.status}
        data-line-range={`${blk.startLine}:${blk.endLine}`}
        onClick={(e) => {
          const img = e.target && e.target.closest ? e.target.closest('img.md-inline-img') : null;
          if (!img) return;
          e.preventDefault();
          e.stopPropagation();
          const diffGrid = img.closest('.md-img-diff-grid');
          if (diffGrid) {
            const beforeImg = diffGrid.querySelector('.is-before img.md-inline-img');
            const afterImg = diffGrid.querySelector('.is-after img.md-inline-img');
            const beforeLabel = diffGrid.querySelector('.is-before .md-img-diff-label')?.textContent?.trim() || 'Base';
            const afterLabel = diffGrid.querySelector('.is-after .md-img-diff-label')?.textContent?.trim() || 'Actual';
            onImageClick({
              src: img.src,
              alt: img.alt || '',
              caption: img.getAttribute('data-img-path') || img.alt || 'Vista previa de imagen',
              beforeSrc: beforeImg ? beforeImg.src : null,
              afterSrc: afterImg ? afterImg.src : null,
              beforeLabel,
              afterLabel
            });
            return;
          }
          onImageClick({
            src: img.src,
            alt: img.alt || '',
            caption: img.getAttribute('data-img-path') || img.alt || 'Vista previa de imagen'
          });
        }}
      />

      {((blkComments.length > 0 && expanded) || isComp) && (
        <CommentThread
          file={file}
          comments={blkComments}
          composerTarget={isComp ? openComposer : null}
          threadKey={threadKey}
          replyTarget={blkTarget}
          relocMap={relocMap}
          commentActions={commentActions}
          onHide={() => onToggleThread(threadKey)}
          onOpenComposer={onOpenComposer}
        />
      )}
    </div>
  );
}

export default function VisualMarkdownView({
  file,
  beforeAssets,
  afterAssets,
  sharedAssets,
  assetsVersion = 0,
  beforeLabel,
  afterLabel,
  baselineOnly,
  visualSubmode,
  fullContext,
  tocOpen,
  onToggleToc,
  fileComments,
  relocMap,
  expandedHunks,
  expandedThreads,
  openComposer,
  commentActions,
  onExpandHunk,
  onToggleThread,
  onExpandThread,
  onOpenComposer,
  onImageClick
}) {
  const cleanMode = visualSubmode === 'clean';
  const blocks = useMemo(() => {
    const perfTimer = PerfLogger.start('visualMarkdown.diffBlocks', {
      path: file.path,
      oldLen: (file.oldText || '').length,
      newLen: (file.newText || '').length
    });
    const out = MarkdownVisualDiff.diffMarkdownBlocks(file.oldText, file.newText, {
      docPath: file.path,
      beforeAssets,
      afterAssets,
      sharedAssets,
      beforeLabel,
      afterLabel,
      baselineOnly
    });
    if (perfTimer) perfTimer.end({ blocks: out.length });
    return out;
  }, [file.path, file.oldText, file.newText, beforeAssets, afterAssets, sharedAssets, assetsVersion, beforeLabel, afterLabel, baselineOnly]);

  useEffect(() => {
    if (!PerfLogger.isEnabled()) return;
    PerfLogger.flushAccum('visualMarkdown.domReset');
  });

  const commentsByBlock = useMemo(
    () => mapCommentsToBlocks(blocks, fileComments),
    [blocks, fileComments]
  );

  const [localTocOpen, setLocalTocOpen] = useState(true);
  const isTocOpen = typeof tocOpen === 'boolean' ? tocOpen : localTocOpen;
  const handleToggleToc = typeof onToggleToc === 'function'
    ? onToggleToc
    : () => setLocalTocOpen((v) => !v);

  const visibleBlocks = useMemo(
    () => (cleanMode ? blocks.filter((b) => b.status !== 'deleted') : blocks),
    [blocks, cleanMode]
  );

  const tocItems = useMemo(() => {
    const raw = MarkdownVisualDiff.extractToc(visibleBlocks, commentsByBlock, commentActions.isCommentResolved);
    return raw.length >= 2 ? raw : [];
  }, [visibleBlocks, commentsByBlock, commentActions.isCommentResolved]);

  if (blocks.length === 0) {
    return (
      <div className="md-visual-container md-rendered">
        <div className="empty-state">Documento vacío.</div>
      </div>
    );
  }

  const items = fullContext || baselineOnly || cleanMode
    ? visibleBlocks.map((b) => ({ type: 'block', block: b }))
    : MarkdownVisualDiff.buildVisualHunks(visibleBlocks, 1);

  function jumpToHeading(blockIndex) {
    const parentHunk = items.find(
      (it) => it.type === 'collapsed' && it.blocks.some((b) => b.blockIndex === blockIndex)
    );
    if (parentHunk) {
      const hunkKey = `${file.path}:${parentHunk.id}`;
      if (!expandedHunks.has(hunkKey)) onExpandHunk(hunkKey);
    }
    setTimeout(() => {
      const el = document.querySelector(`.md-block-wrap[data-block-wrap-index="${blockIndex}"]`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        el.classList.remove('flash-highlight');
        void el.offsetWidth;
        el.classList.add('flash-highlight');
      }
    }, 30);
  }

  const hasToc = tocItems.length >= 2;

  return (
    <div className={`md-visual-layout${hasToc ? ' has-toc' : ''}`}>
      {hasToc && (
        isTocOpen ? (
          <nav className="md-toc-box md-toc-sidebar" aria-label="Índice del documento">
            <div className="md-toc-header">
              <span>📑 Índice ({tocItems.length})</span>
              <button
                type="button"
                className="panel-collapse-btn"
                title="Ocultar índice del documento"
                aria-label="Ocultar índice del documento"
                onClick={handleToggleToc}
              >
                «
              </button>
            </div>
            <div className="md-toc-list">
              {tocItems.map((item) => (
                <button
                  key={item.blockIndex}
                  type="button"
                  className={`md-toc-item lvl-${item.level}`}
                  title={item.text}
                  onClick={() => jumpToHeading(item.blockIndex)}
                >
                  <span className="md-toc-label">
                    {item.hasChanges && <span className="toc-change-dot" title="Sección con cambios" />}
                    <span className="md-toc-text">{item.text}</span>
                  </span>
                  {item.openComments > 0 && (
                    <span className={`toc-comment-pill${item.blockers > 0 ? ' has-blocker' : ''}`}>
                      {item.blockers > 0 ? '🔴 ' : '💬 '}{item.openComments}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </nav>
        ) : (
          <button
            type="button"
            className="md-toc-box md-toc-rail"
            title="Mostrar índice del documento"
            aria-label="Mostrar índice del documento"
            onClick={handleToggleToc}
          >
            <span aria-hidden="true">»</span>
            <span className="rail-label">Índice ({tocItems.length})</span>
          </button>
        )
      )}

      <div className="md-visual-container md-rendered">
      {items.map((it) => {
        if (it.type === 'block') {
          const blk = it.block;
          const tKey = threadKeyForTarget(file.path, { scope: 'block', blockIndex: blk.blockIndex });
          return (
            <VisualBlock
              key={blk.blockIndex}
              file={file}
              blk={blk}
              cleanMode={cleanMode}
              blkComments={commentsByBlock[blk.blockIndex] || []}
              expanded={expandedThreads.has(tKey)}
              openComposer={openComposer}
              relocMap={relocMap}
              commentActions={commentActions}
              onToggleThread={onToggleThread}
              onOpenComposer={onOpenComposer}
              onExpandThread={onExpandThread}
              onImageClick={onImageClick}
            />
          );
        }

        const hunkKey = `${file.path}:${it.id}`;
        if (expandedHunks.has(hunkKey)) {
          return it.blocks.map((blk) => {
            const tKey = threadKeyForTarget(file.path, { scope: 'block', blockIndex: blk.blockIndex });
            return (
              <VisualBlock
                key={blk.blockIndex}
                file={file}
                blk={blk}
                cleanMode={cleanMode}
                blkComments={commentsByBlock[blk.blockIndex] || []}
                expanded={expandedThreads.has(tKey)}
                openComposer={openComposer}
                relocMap={relocMap}
                commentActions={commentActions}
                onToggleThread={onToggleThread}
                onOpenComposer={onOpenComposer}
                onExpandThread={onExpandThread}
                onImageClick={onImageClick}
              />
            );
          });
        }

        const hiddenCount = it.blocks.reduce(
          (acc, b) => acc + (commentsByBlock[b.blockIndex] ? commentsByBlock[b.blockIndex].length : 0),
          0
        );
        return (
          <div key={it.id} className="visual-hunk-sep">
            <button
              type="button"
              className="hunk-expand-btn"
              onClick={() => onExpandHunk(hunkKey)}
            >
              ↕ Mostrar {it.count} bloques sin cambios{hiddenCount > 0 ? ` (💬 ${hiddenCount})` : ''}
            </button>
          </div>
        );
      })}
      </div>
    </div>
  );
}
