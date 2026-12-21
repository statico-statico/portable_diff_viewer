import React, { useEffect, useRef, useState } from 'react';
import { FeedbackManager } from '../core/feedbackManager.js';
import SuggestionBox, { SuggestionEditor } from './SuggestionBox.jsx';

export default function CommentCard({
  comment,
  relocInfo,
  resolution,
  replies,
  isEditing,
  isReplying,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onDelete,
  onToggleResolve,
  onStartReply,
  onCancelReply,
  onSendReply,
  onNotify
}) {
  const catInfo = FeedbackManager.CATEGORIES[comment.category] || FeedbackManager.CATEGORIES.suggestion;
  const isResolved = resolution && resolution.status === 'resolved';

  const origSug = (comment.suggestion && comment.suggestion.originalText) ||
    (comment.anchor && comment.anchor.quote && comment.anchor.quote.exact) ||
    comment.excerpt ||
    '';

  const [editText, setEditText] = useState(comment.text);
  const [editCategory, setEditCategory] = useState(comment.category);
  const [editSugEnabled, setEditSugEnabled] = useState(Boolean(comment.suggestion && comment.suggestion.proposedText));
  const [editProposed, setEditProposed] = useState(comment.suggestion ? comment.suggestion.proposedText : origSug);

  const [replyText, setReplyText] = useState('');
  const replyRef = useRef(null);

  useEffect(() => {
    if (isEditing) {
      setEditText(comment.text);
      setEditCategory(comment.category);
      setEditSugEnabled(Boolean(comment.suggestion && comment.suggestion.proposedText));
      setEditProposed(comment.suggestion ? comment.suggestion.proposedText : origSug);
    }
  }, [isEditing, comment, origSug]);

  useEffect(() => {
    if (isReplying && replyRef.current) {
      replyRef.current.focus();
    }
  }, [isReplying]);

  const edSugUI = SuggestionEditor({
    enabled: editSugEnabled,
    onToggle: () => setEditSugEnabled((v) => !v),
    originalText: origSug,
    proposedText: editProposed,
    onProposedChange: setEditProposed
  });

  function handleSaveEdit() {
    const nextSug = editSugEnabled && editProposed.trim()
      ? { originalText: origSug, proposedText: editProposed.trim() }
      : null;
    if (!editText.trim() && !nextSug) return;
    onSaveEdit(comment.id, {
      text: editText.trim() || 'Propuesta de cambio:',
      category: editCategory,
      suggestion: nextSug
    });
  }

  function handleSendReply() {
    const trimmed = replyText.trim();
    if (!trimmed) return;
    onSendReply(comment.id, trimmed);
    setReplyText('');
  }

  const isAiOrigin = comment.origin === 'ai';
  return (
    <div className={`comment-card${isResolved ? ' is-resolved' : ''}${isAiOrigin ? ' is-ai' : ''}`}>
      <div className="comment-head">
        <div className="comment-meta">
          <span className={`cat-badge ${catInfo.cls}`}>{catInfo.label}</span>
          {isAiOrigin && <span className="origin-badge is-ai">🤖 IA</span>}
          {comment.round && <span className="round-badge">Ronda {comment.round}</span>}
          <strong>{comment.author}</strong>
          <span style={{ color: 'var(--text-subtle)' }}>
            {comment.lineNumber ? `Línea ${comment.lineNumber}` : 'Archivo'}
          </span>
          {comment.inheritedFrom && (
            <span
              className="inherited-badge"
              title={[
                `Hilo abierto heredado de ${comment.inheritedFrom}`,
                comment.carryOver && comment.carryOver.firstIteration && comment.carryOver.firstIteration !== comment.inheritedFrom
                  ? `origen: ${comment.carryOver.firstIteration}`
                  : '',
                comment.carryOver && comment.carryOver.renamedFrom
                  ? `renombrado desde ${comment.carryOver.renamedFrom}`
                  : ''
              ].filter(Boolean).join(' · ')}
            >
              🔗 {comment.inheritedFrom}
            </span>
          )}
          {isResolved && (
            <span className="resolved-badge">
              ✓ Resuelto{resolution.by ? ` (${resolution.by})` : ''}
            </span>
          )}
          {relocInfo && relocInfo.status && relocInfo.status !== 'exact' && relocInfo.note && (
            <span className="relocation-badge">
              {relocInfo.status === 'outdated' ? '⚠ ' : '↻ '}
              {relocInfo.note}
            </span>
          )}
        </div>

        <div className="comment-actions">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onToggleResolve(comment.id, isResolved ? 'open' : 'resolved')}
          >
            {isResolved ? '↺ Reabrir' : '✓ Resolver'}
          </button>
          <button type="button" className="btn btn-sm" onClick={() => onStartReply(comment.id)}>
            ↩ Responder
          </button>
          <button type="button" className="btn btn-sm" onClick={() => onStartEdit(comment.id)}>
            Editar
          </button>
          <button type="button" className="btn btn-sm" onClick={() => onDelete(comment.id)}>
            Eliminar
          </button>
        </div>
      </div>

      {((relocInfo && relocInfo.status !== 'exact' && comment.excerpt) || (comment.anchor && comment.anchor.quote && comment.anchor.quote.exact)) && (
        <div
          className="comment-quote"
          title={(comment.anchor && comment.anchor.quote && comment.anchor.quote.exact) || comment.excerpt}
        >
          {comment.anchor && comment.anchor.quote && comment.anchor.quote.exact
            ? `Selección: "${comment.anchor.quote.exact}"`
            : `Original: "${comment.excerpt}"`}
        </div>
      )}

      {isEditing ? (
        <div className="comment-composer">
          <textarea
            value={editText}
            onChange={(e) => setEditText(e.target.value)}
          />
          {edSugUI.panel}
          <div className="comment-composer-bar">
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <select
                className="select-control"
                style={{ padding: '4px 8px', fontSize: 12 }}
                value={editCategory}
                onChange={(e) => setEditCategory(e.target.value)}
              >
                {Object.keys(FeedbackManager.CATEGORIES).map((key) => (
                  <option key={key} value={key}>
                    {FeedbackManager.CATEGORIES[key].label}
                  </option>
                ))}
              </select>
              {edSugUI.toggleBtn}
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button type="button" className="btn btn-sm" onClick={onCancelEdit}>
                Cancelar
              </button>
              <button type="button" className="btn btn-sm btn-primary" onClick={handleSaveEdit}>
                Guardar
              </button>
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="comment-body">{comment.text}</div>
          {comment.inheritedFrom && !isResolved && relocInfo && (relocInfo.status === 'fuzzy' || relocInfo.status === 'projected' || relocInfo.status === 'on_deleted' || relocInfo.status === 'section_fallback') && (
            <div className={`verify-hint-banner${relocInfo.status === 'on_deleted' ? ' is-deleted' : ''}`}>
              <span>
                {relocInfo.status === 'on_deleted'
                  ? '🗑️ Línea eliminada en esta iteración — verifica si procede resolver.'
                  : '✨ Texto actualizado en esta iteración — listo para verificar.'}
              </span>
              <button
                type="button"
                className="btn btn-sm btn-success"
                onClick={() => onToggleResolve(comment.id, 'resolved')}
              >
                ✓ Marcar resuelto
              </button>
            </div>
          )}
          {comment.suggestion && comment.suggestion.proposedText && (
            <SuggestionBox suggestion={comment.suggestion} onNotify={onNotify} />
          )}
        </>
      )}

      {!isResolved && replies.length > 0 && replies[replies.length - 1].origin === 'ai' && (
        <div className="ai-pending-banner">
          🤖 Respondido por IA — verifica el cambio y marca ✓ Resuelto
        </div>
      )}

      {(replies.length > 0 || isReplying) && (
        <div className="comment-replies">
          {replies.map((rp) => {
            const rpIsAi = rp.origin === 'ai';
            return (
              <div key={rp.id} className={`reply-card${rpIsAi ? ' is-ai' : ''}`}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginBottom: 2 }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                    <strong>{rp.author}</strong>
                    {rpIsAi && <span className="origin-badge is-ai">🤖 IA</span>}
                    {rp.round && <span className="round-badge">Ronda {rp.round}</span>}
                    <span style={{ fontSize: 11, color: 'var(--text-subtle)' }}>respondió</span>
                    {rp.inheritedFrom && (
                      <span className="inherited-badge" style={{ marginLeft: 3, fontSize: 10 }}>
                        {rp.inheritedFrom}
                      </span>
                    )}
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ padding: '1px 6px', fontSize: 11 }}
                    onClick={() => onDelete(rp.id)}
                  >
                    Eliminar
                  </button>
                </div>
                <div style={{ whiteSpace: 'pre-wrap' }}>{rp.text}</div>
              </div>
            );
          })}

          {isReplying && (
            <div className="comment-composer">
              <textarea
                ref={replyRef}
                style={{ minHeight: 48 }}
                placeholder={`Responder a ${comment.author} (ej: "Aplicado en esta iteración...")`}
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                <button type="button" className="btn btn-sm" onClick={onCancelReply}>
                  Cancelar
                </button>
                <button type="button" className="btn btn-sm btn-primary" onClick={handleSendReply}>
                  Enviar respuesta
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
