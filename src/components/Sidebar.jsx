import React from 'react';

const STATUS_BADGE_MAP = {
  modified: ['M', 'status-M'],
  renamed: ['R', 'status-R'],
  added: ['A', 'status-A'],
  deleted: ['D', 'status-D'],
  unchanged: ['=', 'status-U'],
  baseline: ['B', 'status-B']
};

function Sidebar({
  open,
  onToggle,
  files,
  allFilesCount,
  reviewedCount,
  searchQuery,
  onSearchChange,
  filterStatus,
  onFilterStatusChange,
  baselineOnly,
  activePath,
  onSelectFile,
  isReviewed,
  onToggleReviewed,
  getFileCommentBadge
}) {
  if (!open) {
    return (
      <button
        type="button"
        className="sidebar-rail"
        title="Mostrar lista de archivos"
        aria-label="Mostrar lista de archivos"
        onClick={onToggle}
      >
        <span aria-hidden="true">»</span>
        <span className="rail-label">Archivos</span>
      </button>
    );
  }

  const pct = allFilesCount ? Math.round((reviewedCount / allFilesCount) * 100) : 0;

  let lastFolder = null;
  const rows = [];
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const slashIdx = file.path.lastIndexOf('/');
    const folder = slashIdx !== -1 ? file.path.slice(0, slashIdx) : '';
    const baseName = slashIdx !== -1 ? file.path.slice(slashIdx + 1) : file.path;

    if (folder !== lastFolder) {
      lastFolder = folder;
      if (folder) {
        rows.push(
          <div key={`folder:${folder}:${i}`} className="tree-folder-label">
            📁 {folder}
          </div>
        );
      }
    }

    const stInfo = STATUS_BADGE_MAP[file.status] || STATUS_BADGE_MAP.unchanged;
    const cBadge = getFileCommentBadge(file.path);

    rows.push(
      <div
        key={file.path}
        className={`file-item${file.path === activePath ? ' active' : ''}`}
        onClick={() => onSelectFile(file.path)}
      >
        <span className={`status-badge ${stInfo[1]}`}>{stInfo[0]}</span>
        <input
          type="checkbox"
          checked={isReviewed(file.path)}
          title="Marcar como revisado"
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => onToggleReviewed(file.path, e.target.checked)}
        />
        <span className="file-name" title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}>
          {file.oldPath ? `${file.oldPath.split('/').pop()} → ${baseName}` : baseName}
        </span>
        <span className="file-metrics">
          {file.additions > 0 && <span className="c-add">+{file.additions}</span>}
          {file.deletions > 0 && <span className="c-del">-{file.deletions}</span>}
          {cBadge && (
            <span className={`comment-count-badge${cBadge.hasBlocker ? ' has-blocker' : ''}`}>
              {cBadge.text}
            </span>
          )}
        </span>
      </div>
    );
  }

  const chips = baselineOnly
    ? [
        ['all', 'Todos'],
        ['has_comments', '💬 Con comentarios'],
        ['has_blockers', '🔴 Bloqueantes']
      ]
    : [
        ['changed', 'Con cambios'],
        ['modified', 'Modificados'],
        ['added', 'Añadidos'],
        ['deleted', 'Eliminados'],
        ['has_comments', '💬 Con comentarios'],
        ['has_blockers', '🔴 Bloqueantes'],
        ['all', 'Todos']
      ];

  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <span className="sidebar-header-title">📁 Archivos ({files.length})</span>
        {onToggle && (
          <button
            type="button"
            className="panel-collapse-btn"
            title="Ocultar lista de archivos"
            aria-label="Ocultar lista de archivos"
            onClick={onToggle}
          >
            «
          </button>
        )}
      </div>
      <div className="sidebar-controls">
        <input
          className="search-input"
          type="search"
          placeholder="Buscar archivo..."
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
        />
        <div className="filter-chips">
          {chips.map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`chip-btn${filterStatus === key ? ' active' : ''}`}
              onClick={() => onFilterStatusChange(key)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="progress-wrap">
          <div style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>Progreso de revisión</span>
            <strong>{reviewedCount} / {allFilesCount}</strong>
          </div>
          <div className="progress-bar">
            <div className="progress-fill" style={{ width: `${pct}%` }} />
          </div>
        </div>
      </div>

      <div className="file-tree">
        {rows.length === 0 ? (
          <div className="empty-state" style={{ padding: '24px 10px' }}>
            No hay archivos con este filtro.
          </div>
        ) : (
          rows
        )}
      </div>
    </aside>
  );
}

export default React.memo(Sidebar);
