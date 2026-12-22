import React, { useMemo, useState } from 'react';
import { IterationModel } from '../core/iterationModel.js';
import { FeedbackManager } from '../core/feedbackManager.js';
import { formatShortDate } from '../utils/uiHelpers.js';

function countOpenFeedbackForIteration(iter) {
  if (!iter || !iter.feedbackJsonEntries || iter.feedbackJsonEntries.length === 0) {
    return { open: 0, total: 0 };
  }
  const mgr = FeedbackManager.createManager({ initialAuthor: '' });
  mgr.importFeedbackPayloads(
    iter.feedbackJsonEntries.map((e) => ({ filename: e.filename, data: e.rawText }))
  );
  const allRoots = mgr.getComments({ onlyRoot: true });
  const openRoots = mgr.getComments({ onlyRoot: true, resolution: 'open' });
  return { open: openRoots.length, total: allRoots.length };
}

export default function ProjectPickerView({
  workspaceName,
  projects,
  author,
  hasDirHandle,
  onEditAuthor,
  onToggleTheme,
  onChangeFolder,
  onSelectProject,
  onCreateProject,
  onEditProject,
  onOpenProjectSummary
}) {
  const [query, setQuery] = useState('');

  const allProjectCards = useMemo(() => {
    return projects.map((proj) => {
      const latest = proj.iterations[proj.iterations.length - 1] || null;
      const latestStatus = latest ? IterationModel.getIterationStatusInfo(latest.meta.status) : null;
      const latestDocsCount = latest ? Object.keys(latest.textMap || {}).length : 0;
      const latestFeedback = countOpenFeedbackForIteration(latest);
      return {
        proj,
        latest,
        latestStatus,
        latestDocsCount,
        latestFeedback
      };
    });
  }, [projects]);

  const projectCards = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allProjectCards;
    return allProjectCards.filter(({ proj }) => (
      proj.name.toLowerCase().includes(q) ||
      proj.id.toLowerCase().includes(q) ||
      (proj.description || '').toLowerCase().includes(q)
    ));
  }, [allProjectCards, query]);

  return (
    <div className="project-picker-view">
      <header className="picker-topbar">
        <div className="topbar-group">
          <span className="brand-title">🗂️ {workspaceName || 'Proyectos'}</span>
          <span className="pill pill-eq">{projects.length} proyectos</span>
        </div>
        <div className="topbar-group">
          {hasDirHandle && onCreateProject && (
            <button className="btn btn-primary btn-sm" type="button" onClick={onCreateProject}>
              + Nuevo proyecto
            </button>
          )}
          <button className="btn btn-sm" type="button" onClick={onEditAuthor}>
            👤 {author || 'Definir nombre'}
          </button>
          <button className="btn btn-sm" type="button" onClick={onChangeFolder}>
            📂 Cambiar carpeta
          </button>
          <button className="btn btn-sm btn-icon" type="button" onClick={onToggleTheme} title="Cambiar tema">
            🌓
          </button>
        </div>
      </header>

      <main className="picker-container">
        <div className="picker-hero">
          <div>
            <h1>Selecciona un proyecto</h1>
            <p>
              Al abrir un proyecto se carga automáticamente su <strong>última iteración</strong> comparada con la anterior.
            </p>
          </div>
          <input
            className="search-input picker-search"
            type="search"
            placeholder="Filtrar proyectos..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        {projectCards.length === 0 ? (
          <div className="empty-state">No hay proyectos que coincidan con "{query}".</div>
        ) : (
          <div className="project-grid">
            {projectCards.map(({ proj, latest, latestStatus, latestDocsCount, latestFeedback }) => (
              <article key={proj.id} className="project-card">
                <div className="project-card-head">
                  <div>
                    <h2 className="project-card-title">{proj.name}</h2>
                    <div className="project-card-slug">{proj.id}</div>
                  </div>
                  {latestStatus && (
                    <span className={`status-pill tone-${latestStatus.tone}`} title={`Última iteración: ${latestStatus.description}`}>
                      {latestStatus.icon} {latestStatus.label}
                    </span>
                  )}
                </div>

                <p className="project-card-desc">
                  {proj.description || 'Sin descripción registrada en project.json.'}
                </p>

                <div className="project-stats-row">
                  <span><strong>{proj.iterations.length}</strong> iteración(es)</span>
                  <span><strong>{latestDocsCount}</strong> docs en última</span>
                  <span>
                    <strong>{latestFeedback.open}</strong> abiertos / {latestFeedback.total} hilos
                  </span>
                </div>

                <div className="project-iterations-chips">
                  {proj.iterations.map((iter, idx) => {
                    const st = IterationModel.getIterationStatusInfo(iter.meta.status);
                    const isLatest = idx === proj.iterations.length - 1;
                    return (
                      <button
                        key={iter.id}
                        type="button"
                        className={`iter-chip-btn${isLatest ? ' is-latest' : ''}`}
                        title={`Abrir ${iter.meta.title} (${st.label})`}
                        onClick={() => onSelectProject(proj.id, iter.id)}
                      >
                        <span className={`status-dot tone-${st.tone}`} />
                        <span>{iter.id}</span>
                        {isLatest && <span style={{ color: 'var(--accent)' }}>★</span>}
                      </button>
                    );
                  })}
                </div>

                <div className="project-card-footer">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    {onOpenProjectSummary && (
                      <button
                        className="btn btn-sm btn-ghost btn-icon"
                        type="button"
                        title="Resumen ejecutivo del proyecto"
                        onClick={() => onOpenProjectSummary(proj.id)}
                      >
                        📈
                      </button>
                    )}
                    {onEditProject && (
                      <button
                        className="btn btn-sm btn-ghost btn-icon"
                        type="button"
                        title="Editar project.json"
                        onClick={() => onEditProject(proj.id)}
                      >
                        ✏️
                      </button>
                    )}
                    <span style={{ fontSize: 11.5, color: 'var(--text-subtle)' }}>
                      {latest && latest.meta.updatedAt
                        ? `Actualizado: ${formatShortDate(latest.meta.updatedAt)}`
                        : latest
                          ? latest.meta.title
                          : ''}
                    </span>
                  </div>
                  <button
                    className="btn btn-primary btn-sm"
                    type="button"
                    onClick={() => onSelectProject(proj.id, null)}
                  >
                    Abrir última iteración →
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
