import React from 'react';

export default function WorkspaceHeader({
  title,
  showProjectsBack,
  onBackToProjects,
  onToggleSidebar,
  author,
  onEditAuthor,
  viewMode,
  onViewModeChange,
  fullContext,
  onFullContextChange,
  ignoreWhitespace,
  onIgnoreWhitespaceChange,
  includeNonMd,
  onIncludeNonMdChange,
  onOpenSearch,
  onOpenSummary,
  onToggleDrawer,
  badgeText,
  onRefreshFeedback,
  isSnapshotMode,
  autoRefreshState,
  autoRefreshSecInput,
  onAutoRefreshToggle,
  onAutoRefreshSecInputChange,
  onAutoRefreshSecCommit,
  hasDirHandle,
  dirty,
  dirtyCount,
  saveError,
  onSaveFeedback,
  onRetrySave,
  onOpenSnapshot,
  onOpenShortcuts,
  onPrint,
  onChangeFolder,
  onToggleTheme
}) {
  const arAvailable = Boolean(hasDirHandle && !isSnapshotMode);
  const arTitle = !arAvailable
    ? 'Requiere abrir la carpeta con acceso directo (Edge/Chrome) para refrescar automáticamente desde feedback/.'
    : autoRefreshState.paused && autoRefreshState.enabled
      ? `Refresco automático en pausa (pestaña oculta) · cada ${autoRefreshState.intervalSec} s`
      : autoRefreshState.running
        ? `Refresco automático activo cada ${autoRefreshState.intervalSec} s`
        : `Refresco automático desactivado (intervalo: ${autoRefreshState.intervalSec} s)`;

  return (
    <header className="topbar">
      <div className="topbar-group">
        <button
          className="btn btn-sm btn-icon"
          type="button"
          title="Mostrar/ocultar lista de archivos"
          onClick={onToggleSidebar}
        >
          ☰
        </button>
        {showProjectsBack && (
          <button
            className="btn btn-sm btn-ghost"
            type="button"
            title="Volver a la selección de proyectos"
            onClick={onBackToProjects}
          >
            ← Proyectos
          </button>
        )}
        <span className="brand-title">📄 {title}</span>
        <button
          className="btn btn-sm"
          type="button"
          title="Cambiar nombre de revisor"
          onClick={onEditAuthor}
        >
          👤 {author || 'Definir nombre'}
        </button>
      </div>

      <div className="topbar-group">
        <div className="segmented" role="tablist" aria-label="Modo de visualización">
          <button
            type="button"
            className={viewMode === 'visual' ? 'active' : ''}
            onClick={() => onViewModeChange('visual')}
          >
            Visual Markdown
          </button>
          <button
            type="button"
            className={viewMode === 'split' ? 'active' : ''}
            onClick={() => onViewModeChange('split')}
          >
            Lado a lado
          </button>
          <button
            type="button"
            className={viewMode === 'unified' ? 'active' : ''}
            onClick={() => onViewModeChange('unified')}
          >
            Unificado
          </button>
        </div>

        <div className="segmented" role="group" aria-label="Alcance del documento">
          <button
            type="button"
            className={fullContext ? 'active' : ''}
            onClick={() => onFullContextChange(true)}
          >
            Completo
          </button>
          <button
            type="button"
            className={!fullContext ? 'active' : ''}
            onClick={() => onFullContextChange(false)}
          >
            Solo cambios
          </button>
        </div>

        <label className="toggle-label">
          <input
            type="checkbox"
            checked={ignoreWhitespace}
            onChange={(e) => onIgnoreWhitespaceChange(e.target.checked)}
          />
          Ignorar espacios
        </label>
        <label className="toggle-label">
          <input
            type="checkbox"
            checked={includeNonMd}
            onChange={(e) => onIncludeNonMdChange(e.target.checked)}
          />
          Incluir otros textos
        </label>
      </div>

      <div className="topbar-group">
        <button
          className="btn btn-sm"
          type="button"
          title="Buscar texto en todos los documentos (Ctrl+Shift+F)"
          onClick={onOpenSearch}
        >
          🔍 Buscar
        </button>
        <button
          className="btn btn-sm"
          type="button"
          title="Ver resumen ejecutivo y semáforo de revisión"
          onClick={onOpenSummary}
        >
          📊 Resumen
        </button>
        <button className="btn btn-sm" type="button" onClick={onToggleDrawer}>
          💬 Comentarios <span className="comment-count-badge">{badgeText}</span>
        </button>
        <button
          className="btn btn-sm"
          type="button"
          title="Refrescar comentarios JSON de la carpeta feedback/"
          onClick={onRefreshFeedback}
        >
          🔄 Refrescar
        </button>

        {!isSnapshotMode && (
          <div
            className={`auto-refresh-control${!arAvailable ? ' is-unavailable' : ''}${autoRefreshState.running && arAvailable ? ' is-active' : ''}`}
            title={arTitle}
          >
            <label className="auto-refresh-toggle">
              <input
                type="checkbox"
                checked={autoRefreshState.enabled}
                disabled={!arAvailable}
                onChange={(e) => onAutoRefreshToggle(e.target.checked)}
              />
              <span className="auto-refresh-dot" aria-hidden="true" />
              <span>Auto</span>
            </label>
            <input
              className="auto-refresh-input"
              type="number"
              min={5}
              max={3600}
              step={5}
              disabled={!arAvailable}
              value={autoRefreshSecInput}
              aria-label="Segundos entre refrescos automáticos"
              onChange={(e) => onAutoRefreshSecInputChange(e.target.value)}
              onBlur={(e) => onAutoRefreshSecCommit(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  onAutoRefreshSecCommit(e.target.value);
                  e.target.blur();
                }
              }}
            />
            <span className="auto-refresh-unit">s</span>
          </div>
        )}

        <button
          className={`btn btn-sm ${dirty ? 'btn-warning' : 'btn-success'}`}
          type="button"
          title="Guardar feedback (Ctrl+S)"
          onClick={onSaveFeedback}
        >
          💾 Guardar feedback
        </button>
        {saveError && !isSnapshotMode && (
          <button
            className="btn btn-sm btn-warning"
            type="button"
            title={saveError.message || 'Reintentar guardado en feedback/'}
            onClick={onRetrySave || onSaveFeedback}
          >
            ↻ Reintentar
          </button>
        )}
        <span className={`pill ${dirty ? 'pill-dirty' : 'pill-saved'}`}>
          {dirty ? `● Sin guardar (${dirtyCount})` : '✓ Guardado'}
        </span>
        <button className="btn btn-sm" type="button" onClick={onOpenSnapshot}>
          📦 Exportar HTML
        </button>
        <button
          className="btn btn-sm btn-icon"
          type="button"
          title="Atajos de teclado (?)"
          aria-label="Atajos de teclado"
          onClick={onOpenShortcuts}
        >
          ⌨️
        </button>
        <button className="btn btn-sm btn-icon" type="button" title="Imprimir o guardar en PDF" onClick={onPrint}>
          🖨️
        </button>
        <button className="btn btn-sm" type="button" onClick={onChangeFolder}>
          📂 Cambiar
        </button>
        <button className="btn btn-sm btn-icon" type="button" title="Cambiar tema" onClick={onToggleTheme}>
          🌓
        </button>
      </div>
    </header>
  );
}
