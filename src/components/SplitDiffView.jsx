import React from 'react';
import { MarkdownVisualDiff } from '../core/markdownVisualDiff.js';
import { commentsForLine, isSameTarget, threadKeyForTarget } from '../utils/uiHelpers.js';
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

export default function SplitDiffView({
  file,
  beforeLabel,
  afterLabel,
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
    ? file.splitRows.map((r) => ({ type: 'row', row: r }))
    : file.splitHunks;

  function renderBaselineRow(pair, idx) {
    const op = pair.right;
    if (!op) return null;
    const rightC = commentsForLine(fileComments, 'after', op.newLine);
    const target = {
      scope: 'line',
      side: 'after',
      lineNumber: op.newLine,
      blockIndex: null,
      excerpt: op.text
    };
    const tKey = threadKeyForTarget(file.path, target);
    const isComp = isSameTarget(openComposer, target);
    const isExpanded = rightC.length > 0 && expandedThreads.has(tKey);

    return (
      <React.Fragment key={`b-${idx}`}>
        <tr className="diff-row" data-new-line={op.newLine} data-thread-key={rightC.length > 0 ? tKey : undefined}>
          <td className="ln">{op.newLine}</td>
          <td className="act-cell">
            {rightC.length > 0 ? (
              <BubbleButton
                comments={rightC}
                isCommentResolved={commentActions.isCommentResolved}
                isOpen={isExpanded}
                onClick={() => onToggleThread(tKey)}
              />
            ) : (
              <button
                type="button"
                className="line-add-btn"
                title="Comentar esta línea"
                onClick={() => onOpenComposer(target)}
              >
                +
              </button>
            )}
          </td>
          <td>{op.text}</td>
        </tr>
        {(isExpanded || isComp) && (
          <tr>
            <td colSpan={3} style={{ padding: '4px 8px' }}>
              <CommentThread
                file={file}
                comments={rightC}
                composerTarget={isComp ? openComposer : null}
                threadKey={tKey}
                replyTarget={target}
                relocMap={relocMap}
                commentActions={commentActions}
                onHide={() => onToggleThread(tKey)}
                onOpenComposer={onOpenComposer}
              />
            </td>
          </tr>
        )}
      </React.Fragment>
    );
  }

  function renderSideCells(op, sideName, withDivider, sideComments) {
    if (!op) {
      return (
        <>
          <td className={`ln cell-empty${withDivider ? ' with-divider' : ''}`} />
          <td className="act-cell cell-empty" />
          <td className="cell-empty" />
        </>
      );
    }

    const ln = sideName === 'before' ? op.oldLine : op.newLine;
    const lnCls = op.type === 'delete' ? 'cell-del-ln' : op.type === 'insert' ? 'cell-add-ln' : '';
    const cellCls = op.type === 'delete' ? 'cell-del' : op.type === 'insert' ? 'cell-add' : '';
    const target = {
      scope: 'line',
      side: sideName,
      lineNumber: ln,
      blockIndex: null,
      excerpt: op.text
    };
    const tKey = threadKeyForTarget(file.path, target);
    const isExpanded = expandedThreads.has(tKey);

    return (
      <>
        <td className={`ln ${lnCls}${withDivider ? ' with-divider' : ''}`}>{ln != null ? ln : ''}</td>
        <td className={`act-cell ${cellCls}`}>
          {sideComments.length > 0 ? (
            <BubbleButton
              comments={sideComments}
              isCommentResolved={commentActions.isCommentResolved}
              isOpen={isExpanded}
              onClick={() => onToggleThread(tKey)}
            />
          ) : (
            <button
              type="button"
              className="line-add-btn"
              title="Comentar esta línea"
              onClick={() => onOpenComposer(target)}
            >
              +
            </button>
          )}
        </td>
        {op.wordParts ? (
          <td
            className={cellCls}
            dangerouslySetInnerHTML={{ __html: renderWordPartsHtml(op.wordParts, op.type === 'insert') }}
          />
        ) : (
          <td className={cellCls}>{op.text}</td>
        )}
      </>
    );
  }

  function renderSplitRow(pair, idx) {
    if (baselineOnly) return renderBaselineRow(pair, idx);

    const isChanged = (pair.left && pair.left.type !== 'equal') || (pair.right && pair.right.type !== 'equal');
    const leftC = pair.left ? commentsForLine(fileComments, 'before', pair.left.oldLine) : [];
    const rightC = pair.right ? commentsForLine(fileComments, 'after', pair.right.newLine) : [];
    const mergedC = leftC.concat(rightC);

    const leftTarget = pair.left ? { scope: 'line', side: 'before', lineNumber: pair.left.oldLine, blockIndex: null, excerpt: pair.left.text } : null;
    const rightTarget = pair.right ? { scope: 'line', side: 'after', lineNumber: pair.right.newLine, blockIndex: null, excerpt: pair.right.text } : null;
    const leftKey = leftTarget ? threadKeyForTarget(file.path, leftTarget) : null;
    const rightKey = rightTarget ? threadKeyForTarget(file.path, rightTarget) : null;

    const compLeft = leftTarget && isSameTarget(openComposer, leftTarget);
    const compRight = rightTarget && isSameTarget(openComposer, rightTarget);
    const activeKey = rightC.length > 0 || compRight ? rightKey : leftKey;
    const replyTgt = rightC.length > 0 || compRight ? rightTarget : leftTarget;
    const isExpanded = (leftKey && leftC.length > 0 && expandedThreads.has(leftKey)) ||
      (rightKey && rightC.length > 0 && expandedThreads.has(rightKey));

    return (
      <React.Fragment key={`r-${idx}`}>
        <tr
          className={`diff-row${isChanged ? ' change-anchor' : ''}`}
          data-old-line={pair.left && pair.left.oldLine != null ? pair.left.oldLine : undefined}
          data-new-line={pair.right && pair.right.newLine != null ? pair.right.newLine : undefined}
          data-thread-key={mergedC.length > 0 ? activeKey : undefined}
        >
          {renderSideCells(pair.left, 'before', false, leftC)}
          {renderSideCells(pair.right, 'after', true, rightC)}
        </tr>
        {((mergedC.length > 0 && isExpanded) || compLeft || compRight) && (
          <tr>
            <td colSpan={6} style={{ padding: '4px 8px' }}>
              <CommentThread
                file={file}
                comments={mergedC}
                composerTarget={compLeft || compRight ? openComposer : null}
                threadKey={activeKey}
                replyTarget={replyTgt}
                relocMap={relocMap}
                commentActions={commentActions}
                onHide={() => onToggleThread(activeKey)}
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
        {baselineOnly ? (
          <>
            <colgroup>
              <col className="col-num" />
              <col className="col-act" />
              <col />
            </colgroup>
            <thead>
              <tr>
                <th colSpan={3} className="diff-col-head">
                  Versión base ({afterLabel})
                </th>
              </tr>
            </thead>
          </>
        ) : (
          <>
            <colgroup>
              <col className="col-num" />
              <col className="col-act" />
              <col />
              <col className="col-num" />
              <col className="col-act" />
              <col />
            </colgroup>
            <thead>
              <tr>
                <th colSpan={3} className="diff-col-head">Base ({beforeLabel})</th>
                <th colSpan={3} className="diff-col-head with-divider">Iteración ({afterLabel})</th>
              </tr>
            </thead>
          </>
        )}
        <tbody>
          {items.map((it, idx) => {
            if (it.type === 'row') {
              return renderSplitRow(it.row, idx);
            }
            const hunkKey = `${file.path}:${it.id}`;
            if (expandedHunks.has(hunkKey)) {
              return it.rows.map((r, rIdx) => renderSplitRow(r, `${idx}-${rIdx}`));
            }
            const hiddenCount = it.rows.reduce((acc, r) => {
              const lc = r.left ? commentsForLine(fileComments, 'before', r.left.oldLine).length : 0;
              const rc = r.right ? commentsForLine(fileComments, 'after', r.right.newLine).length : 0;
              return acc + lc + rc;
            }, 0);
            return (
              <tr key={it.id} className="hunk-sep">
                <td colSpan={6}>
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
