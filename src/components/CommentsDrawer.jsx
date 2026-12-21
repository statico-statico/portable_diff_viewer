import React from 'react';
import { FeedbackManager } from '../core/feedbackManager.js';
import { ProjectLoader } from '../core/projectLoader.js';
import { CommentRelocator } from '../core/commentRelocator.js';

export default function CommentsDrawer({
  open,
  onClose,
  author,
  authors,
  onlyMyComments,
  onToggleMyComments,
  onlyPendingComments,
  onTogglePendingComments,
  authorFilter,
  onAuthorFilterChange,
  categoryFilter,
  onCategoryFilterChange,
  comments,
  openCount,
  myCount,
  comparisonFiles,
  isCommentResolved,
  getRepliesCount,
  onJumpToComment,
  onImportJsonFiles,
  onRefreshFeedback,
  hasDirHandle,
  onCopyMdSummary,
  onOpenAiExport,
  onExpandAll,
  onCollapseAll,
  exportAllAuthors,
  onExportAllAuthorsChange
}) {
  if (!open) return null;

  const meNorm = ProjectLoader.stripAccents(author || '');
  const filtered = comments.filter((c) => {
    if (onlyMyComments && meNorm && ProjectLoader.stripAccents(c.author) !== meNorm) return false;
    if (!onlyMyComments && authorFilter !== 'all' && c.author !== authorFilter) return false;
    if (categoryFilter !== 'all' && c.category !== categoryFilter) return false;
    if (onlyPendingComments && isCommentResolved(c.id)) return false;
    return true;
  });

  return (
    <aside className="drawer">
      <div className="drawer-header">
        <strong>💬 Feedback y Comentarios</strong>
        <button type="button" className="btn btn-sm btn-icon" onClick={onClose}>
          ✕
        </button>
      </div>

      <div className="drawer-controls">
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            type="button"
            className={`btn btn-sm${onlyMyComments ? ' btn-chip-active' : ''}`}
            onClick={onToggleMyComments}
          >
            👤 Mis comentarios{author ? ` (${myCount})` : ''}
          </button>
          <button
            type="button"
            className={`btn btn-sm${onlyPendingComments ? ' btn-chip-active' : ''}`}
            onClick={onTogglePendingComments}
          >
            ⏳ Solo pendientes ({openCount})
          </button>
          <select
            className="select-control"
            style={{ flex: 1, padding: '4px 6px', fontSize: 12 }}
            disabled={onlyMyComments}
            value={authorFilter}
            onChange={(e) => onAuthorFilterChange(e.target.value)}
          >
            <option value="all">Todos los autores</option>
            {authors.map((a) => (
              <option key={a} value={a}>{a}</option>
            ))}
          </select>
          <select
            className="select-control"
            style={{ flex: 1, padding: '4px 6px', fontSize: 12 }}
            value={categoryFilter}
            onChange={(e) => onCategoryFilterChange(e.target.value)}
          >
            <option value="all">Todas las categorías</option>
            <option value="suggestion">Sugerencia</option>
            <option value="question">Duda</option>
            <option value="blocker">Bloqueante</option>
            <option value="approval">Aprobado</option>
          </select>
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-sm" onClick={onImportJsonFiles}>
            📥 Importar JSON (N)
          </button>
          {hasDirHandle && (
            <button type="button" className="btn btn-sm" onClick={onRefreshFeedback}>
              🔄 Recargar feedback/
            </button>
          )}
          <button type="button" className="btn btn-sm" onClick={onCopyMdSummary}>
            📋 Copiar resumen
          </button>
          <button type="button" className="btn btn-sm btn-primary" onClick={onOpenAiExport}>
            🤖 Exportar para IA
          </button>
          <button type="button" className="btn btn-sm" onClick={onExpandAll}>
            💬+ Expandir todos
          </button>
          <button type="button" className="btn btn-sm" onClick={onCollapseAll}>
            💬- Contraer todos
          </button>
        </div>

        <label className="toggle-label">
          <input
            type="checkbox"
            checked={exportAllAuthors}
            onChange={(e) => onExportAllAuthorsChange(e.target.checked)}
          />
          Incluir comentarios de otros autores al guardar JSON
        </label>
      </div>

      <div className="drawer-list">
        {filtered.length === 0 ? (
          <div className="empty-state" style={{ padding: '28px 10px' }}>
            Sin comentarios para este filtro.
          </div>
        ) : (
          filtered.map((c) => {
            const catInfo = FeedbackManager.CATEGORIES[c.category] || FeedbackManager.CATEGORIES.suggestion;
            const isRes = isCommentResolved(c.id);
            const replyCount = getRepliesCount(c.id);
            const targetF = (comparisonFiles || []).find((f) => f.path === c.file);
            const reloc = targetF ? CommentRelocator.relocateCommentForFile(c, targetF) : null;
            const effLine = reloc && reloc.lineNumber ? reloc.lineNumber : c.lineNumber;
            const effSide = reloc && reloc.side ? reloc.side : c.side;

            return (
              <div
                key={c.id}
                className="drawer-item"
                onClick={() => onJumpToComment(c, effSide, effLine, reloc)}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' }}>
                    <span className={`cat-badge ${catInfo.cls}`}>{catInfo.label}</span>
                    {c.inheritedFrom && (
                      <span className="inherited-badge" style={{ fontSize: 10 }}>
                        🔗 {c.inheritedFrom}
                      </span>
                    )}
                    {isRes && <span className="resolved-badge">✓ Resuelto</span>}
                    {reloc && reloc.status === 'outdated' && (
                      <span className="relocation-badge">⚠ Desact.</span>
                    )}
                  </span>
                  <span style={{ fontSize: 11, color: 'var(--text-subtle)' }}>
                    {c.author}{replyCount ? ` · ${replyCount} resp.` : ''}
                  </span>
                </div>

                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 12, fontWeight: 600, marginTop: 4 }}>
                  {c.file}{effLine ? ` : L${effLine}` : ''}
                </div>

                {c.excerpt && <div className="drawer-excerpt">{c.excerpt}</div>}
                <div style={{ fontSize: 13, marginTop: 4 }}>{c.text}</div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
