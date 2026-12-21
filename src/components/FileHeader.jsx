import React from 'react';

const STATUS_LABELS = {
  modified: ['Modificado', 'pill-mod'],
  added: ['Añadido', 'pill-add'],
  deleted: ['Eliminado', 'pill-del'],
  unchanged: ['Sin cambios', 'pill-eq'],
  baseline: ['Base', 'pill-base']
};

export default function FileHeader({
  file,
  reviewed,
  onToggleReviewed,
  onPrevChange,
  onNextChange,
  onExpandAllComments,
  onCollapseAllComments,
  onAddFileComment
}) {
  if (!file) return null;

  const sInfo = STATUS_LABELS[file.status] || STATUS_LABELS.unchanged;
  const tot = file.additions + file.deletions;
  const addBlocks = tot ? Math.round((file.additions / tot) * 5) : 0;
  const delBlocks = tot ? Math.min(5 - addBlocks, Math.round((file.deletions / tot) * 5)) : 0;

  return (
    <div className="file-header">
      <div className="file-header-left">
        <span className={`pill ${sInfo[1]}`}>{sInfo[0]}</span>
        <span className="file-path-title">{file.path}</span>
        {file.status !== 'baseline' && (
          <>
            <div className="diffstat-blocks" aria-hidden="true">
              {[0, 1, 2, 3, 4].map((b) => (
                <span key={b} className={b < addBlocks ? 'add' : b < addBlocks + delBlocks ? 'del' : ''} />
              ))}
            </div>
            <span className="file-metrics">
              <span className="c-add">+{file.additions}</span>
              <span className="c-del">-{file.deletions}</span>
            </span>
          </>
        )}
      </div>

      <div className="topbar-group">
        {file.status !== 'baseline' && (
          <>
            <button className="btn btn-sm" type="button" title="Cambio anterior (Alt+↑)" onClick={onPrevChange}>
              ↑ Anterior
            </button>
            <button className="btn btn-sm" type="button" title="Siguiente cambio (Alt+↓)" onClick={onNextChange}>
              ↓ Siguiente
            </button>
          </>
        )}
        <button className="btn btn-sm" type="button" title="Expandir todos los comentarios" onClick={onExpandAllComments}>
          💬+ Expandir
        </button>
        <button className="btn btn-sm" type="button" title="Contraer todos los comentarios" onClick={onCollapseAllComments}>
          💬- Contraer
        </button>
        <button className="btn btn-sm" type="button" onClick={onAddFileComment}>
          💬 Comentar archivo
        </button>
        <label className="toggle-label" style={{ fontWeight: 600, color: 'var(--text)' }}>
          <input
            type="checkbox"
            checked={reviewed}
            onChange={(e) => onToggleReviewed(e.target.checked)}
          />
          Revisado
        </label>
      </div>
    </div>
  );
}
