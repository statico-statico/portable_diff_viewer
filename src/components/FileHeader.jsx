import React from 'react';

const STATUS_LABELS = {
  modified: ['Modificado', 'pill-mod'],
  renamed: ['Renombrado', 'pill-ren'],
  added: ['Añadido', 'pill-add'],
  deleted: ['Eliminado', 'pill-del'],
  unchanged: ['Sin cambios', 'pill-eq'],
  baseline: ['Base', 'pill-base']
};

const EVO_LABEL_MAP = {
  baseline: 'Base',
  added: 'A',
  deleted: 'D',
  modified: 'M',
  renamed: 'R',
  unchanged: '=',
  absent: '—'
};

export default function FileHeader({
  file,
  reviewed,
  fileEvolution,
  selectedBaseId,
  selectedTargetId,
  viewMode,
  visualSubmode,
  onVisualSubmodeChange,
  onSelectIteration,
  onToggleReviewed,
  onPrevChange,
  onNextChange,
  onPrevComment,
  onNextComment,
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
    <>
      <div className="file-header">
        <div className="file-header-left">
          <span className={`pill ${sInfo[1]}`}>{sInfo[0]}</span>
          <span className="file-path-title">
            {file.oldPath ? (
              <>
                <span className="rename-old-path">{file.oldPath} → </span>
                {file.path}
              </>
            ) : (
              file.path
            )}
          </span>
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
          {viewMode === 'visual' && file.isMarkdown && file.status !== 'baseline' && onVisualSubmodeChange && (
            <div className="segmented" role="group" aria-label="Submodo visual Markdown">
              <button
                type="button"
                className={visualSubmode !== 'clean' ? 'active' : ''}
                onClick={() => onVisualSubmodeChange('diff')}
              >
                Control de cambios
              </button>
              <button
                type="button"
                className={visualSubmode === 'clean' ? 'active' : ''}
                onClick={() => onVisualSubmodeChange('clean')}
              >
                Vista final limpia
              </button>
            </div>
          )}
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
          {onPrevComment && onNextComment && (
            <>
              <button className="btn btn-sm" type="button" title="Comentario abierto anterior (Alt+Shift+↑)" onClick={onPrevComment}>
                💬↑
              </button>
              <button className="btn btn-sm" type="button" title="Siguiente comentario abierto (Alt+Shift+↓)" onClick={onNextComment}>
                💬↓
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

      {fileEvolution && fileEvolution.length > 1 && (
        <div className="file-evolution-strip" aria-label="Evolución del archivo entre iteraciones">
          <span className="file-evolution-label">Evolución:</span>
          {fileEvolution.map((ev) => {
            const isCurrent = ev.iterationId === selectedTargetId;
            const isBase = ev.iterationId === selectedBaseId;
            const titleText = ev.status === 'absent'
              ? `${ev.iterationId}: no existe en esta iteración`
              : ev.status === 'baseline'
                ? `${ev.iterationId}: versión base`
                : `${ev.iterationId}: ${ev.status} (+${ev.additions} -${ev.deletions})`;
            return (
              <button
                key={ev.iterationId}
                type="button"
                className={`evo-chip st-${ev.status}${isCurrent ? ' is-current' : ''}${isBase ? ' is-base' : ''}`}
                title={titleText}
                onClick={() => onSelectIteration && onSelectIteration(ev.iterationId)}
              >
                <span>{ev.iterationId}</span>
                <span>({EVO_LABEL_MAP[ev.status] || ev.status})</span>
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}
