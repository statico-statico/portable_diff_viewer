import React from 'react';
import { MarkdownVisualDiff } from '../core/markdownVisualDiff.js';
import { commentsForUnifiedOp, isSameTarget, threadKeyForTarget } from '../utils/uiHelpers.js';
import CommentThread, { BubbleButton } from './CommentThread.jsx';

function renderWordPartsHtml(parts, isAdd) {
  const cls = isAdd ? 'wd-add' : 'wd-del';
  return parts
    .map((pt) => {
      const esc = MarkdownVisualDiff.escapeHtml(pt.text);
      return pt.changed ? `<mark class="${cls}">${esc}</mark>` : esc;
    })
    .join('');
}

export default function UnifiedDiffView({
  file,
  baselineOnly,
  fullContext,
  fileComments,
  relocMap,
  expandedHunks,
  expandedThreads,
  openComposer,
  commentActions,
  onExpandHunk,
  onToggleThread,
  onOpenComposer
}) {
  const items = fullContext || baselineOnly
    ? file.ops.map((op) => ({ type: 'op', op }))
    : file.hunks;

  function renderOpRow(op, idx) {
    const lineComments = commentsForUnifiedOp(fileComments, op);
    const targetSide = op.type === 'delete'
      ? 'before'
      : op.type === 'equal' && lineComments.length > 0 && lineComments[0].side === 'before'
        ? 'before'
        : 'after';
    const targetLine = targetSide === 'before' ? op.oldLine : op.newLine;
    const lineTarget = {
      scope: 'line',
      side: targetSide,
      lineNumber: targetLine,
      blockIndex: null,
      excerpt: op.text
    };
    const threadKey = threadKeyForTarget(file.path, lineTarget);

    const isComp = isSameTarget(openComposer, lineTarget) ||
      (op.type === 'equal' && isSameTarget(openComposer, { scope: 'line', side: 'before', lineNumber: op.oldLine, blockIndex: null }));
    const isExpanded = expandedThreads.has(threadKey) ||
      (op.type === 'equal' && expandedThreads.has(`line:${file.path}:before:${op.oldLine}`)) ||
      (op.type === 'equal' && expandedThreads.has(`line:${file.path}:after:${op.newLine}`));

    const rowCls = `diff-row${op.type === 'insert' ? ' row-add change-anchor' : op.type === 'delete' ? ' row-del change-anchor' : ''}`;

    return (
      <React.Fragment key={`u-${idx}`}>
        <tr
          className={rowCls}
          data-old-line={op.oldLine != null ? op.oldLine : undefined}
          data-new-line={op.newLine != null ? op.newLine : undefined}
          data-thread-key={lineComments.length > 0 ? threadKey : undefined}
        >
          <td className="ln">{op.oldLine != null ? op.oldLine : ''}</td>
          <td className="ln">{op.newLine != null ? op.newLine : ''}</td>
          <td className="act-cell">
            {lineComments.length > 0 ? (
              <BubbleButton
                comments={lineComments}
                isCommentResolved={commentActions.isCommentResolved}
                isOpen={isExpanded}
                onClick={() => onToggleThread(threadKey)}
              />
            ) : (
              <button
                type="button"
                className="line-add-btn"
                title="Comentar esta línea"
                onClick={() => onOpenComposer(lineTarget)}
              >
                +
              </button>
            )}
          </td>
          <td className="sign">{op.type === 'insert' ? '+' : op.type === 'delete' ? '-' : ' '}</td>
          {op.wordParts ? (
            <td dangerouslySetInnerHTML={{ __html: renderWordPartsHtml(op.wordParts, op.type === 'insert') }} />
          ) : (
            <td>{op.text}</td>
          )}
        </tr>
        {((lineComments.length > 0 && isExpanded) || isComp) && (
          <tr>
            <td colSpan={5} style={{ padding: '4px 8px' }}>
              <CommentThread
                file={file}
                comments={lineComments}
                composerTarget={isComp ? openComposer : null}
                threadKey={threadKey}
                replyTarget={lineTarget}
                relocMap={relocMap}
                commentActions={commentActions}
                onHide={() => onToggleThread(threadKey)}
                onOpenComposer={onOpenComposer}
              />
            </td>
          </tr>
        )}
      </React.Fragment>
    );
  }

  return (
    <div className="diff-box">
      <table className="diff-table">
        <colgroup>
          <col className="col-num" />
          <col className="col-num" />
          <col className="col-act" />
          <col className="col-sign" />
          <col />
        </colgroup>
        <tbody>
          {items.map((it, idx) => {
            if (it.type === 'op') {
              return renderOpRow(it.op, idx);
            }
            const hunkKey = `${file.path}:${it.id}`;
            if (expandedHunks.has(hunkKey)) {
              return it.ops.map((op, oIdx) => renderOpRow(op, `${idx}-${oIdx}`));
            }
            const hiddenCount = it.ops.reduce(
              (acc, o) => acc + commentsForUnifiedOp(fileComments, o).length,
              0
            );
            return (
              <tr key={it.id} className="hunk-sep">
                <td colSpan={5}>
                  <button
                    type="button"
                    className="hunk-expand-btn"
                    onClick={() => onExpandHunk(hunkKey)}
                  >
                    ↕ Mostrar {it.count} líneas sin cambios{hiddenCount > 0 ? ` (💬 ${hiddenCount})` : ''}
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
