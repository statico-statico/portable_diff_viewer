import React from 'react';
import CommentCard from './CommentCard.jsx';
import CommentComposer from './CommentComposer.jsx';

export function BubbleButton({ comments, isCommentResolved, isOpen, onClick }) {
  const openC = comments.filter((c) => !isCommentResolved(c.id));
  const allResolved = comments.length > 0 && openC.length === 0;
  const hasBlocker = openC.some((c) => c.category === 'blocker');
  const first = comments[0];

  const cls = [
    'comment-bubble-btn',
    allResolved ? 'all-resolved' : hasBlocker ? 'has-blocker' : '',
    isOpen ? 'is-open' : ''
  ].filter(Boolean).join(' ');

  const text = allResolved
    ? `✓💬${comments.length > 1 ? ` ${comments.length}` : ''}`
    : comments.length > 1
      ? `💬 ${comments.length}`
      : hasBlocker
        ? '💬!'
        : '💬';

  const title = `${comments.length} hilo(s) — ${first.author}: ${first.text.slice(0, 80)}${allResolved ? ' [Resuelto]' : ''} (clic para abrir/ocultar)`;

  return (
    <button
      type="button"
      className={cls}
      title={title}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      {text}
    </button>
  );
}

export default function CommentThread({
  file,
  comments,
  composerTarget,
  threadKey,
  replyTarget,
  relocMap,
  commentActions,
  onHide,
  onOpenComposer
}) {
  return (
    <div className="comment-thread" data-thread-key={threadKey || undefined}>
      {comments.length > 0 && threadKey && (
        <div className="thread-header">
          <span>
            💬 {comments.length} {comments.length === 1 ? 'hilo' : 'hilos'}
          </span>
          <div style={{ display: 'flex', gap: 6 }}>
            {replyTarget && !composerTarget && (
              <button type="button" className="btn btn-sm" onClick={() => onOpenComposer(replyTarget)}>
                + Nuevo comentario aquí
              </button>
            )}
            <button type="button" className="btn btn-sm" onClick={onHide}>
              ✕ Ocultar
            </button>
          </div>
        </div>
      )}

      {comments.map((cm) => (
        <CommentCard
          key={cm.id}
          comment={cm}
          relocInfo={relocMap ? relocMap[cm.id] : null}
          resolution={commentActions.getResolution(cm.id)}
          replies={commentActions.getReplies(cm.id)}
          isEditing={commentActions.editingCommentId === cm.id}
          isReplying={commentActions.replyingToId === cm.id}
          onStartEdit={commentActions.onStartEdit}
          onCancelEdit={commentActions.onCancelEdit}
          onSaveEdit={commentActions.onSaveEdit}
          onDelete={commentActions.onDelete}
          onToggleResolve={commentActions.onToggleResolve}
          onStartReply={commentActions.onStartReply}
          onCancelReply={commentActions.onCancelReply}
          onSendReply={commentActions.onSendReply}
          onNotify={commentActions.onNotify}
        />
      ))}

      {composerTarget && (
        <CommentComposer
          file={file}
          target={composerTarget}
          onSubmit={commentActions.onSubmitNew}
          onCancel={commentActions.onCancelNew}
        />
      )}
    </div>
  );
}
