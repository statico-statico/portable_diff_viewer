import React, { useMemo } from 'react';
import { ProjectSummary } from '../core/projectSummary.js';
import { downloadTextFile } from '../utils/uiHelpers.js';

export default function ProjectSummaryModal({
  open,
  project,
  includeNonMd,
  isSnapshotMode,
  onClose,
  onSelectIteration,
  onEditProject,
  onNotify
}) {
  const summary = useMemo(() => {
    if (!open || !project) return null;
    return ProjectSummary.buildProjectExecutiveSummary(project, { includeNonMd });
  }, [open, project, includeNonMd]);

  if (!open || !summary) return null;

  const t = summary.totals;
  const dateStr = new Date().toISOString().slice(0, 10);

  function copyMarkdown() {
    const md = ProjectSummary.exportProjectSummaryMarkdown(summary);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(md)
        .then(() => onNotify('Acta ejecutiva de proyecto copiada en Markdown.'))
        .catch(() => downloadTextFile(`acta_proyecto_${summary.projectId}_${dateStr}.md`, md, 'text/markdown;charset=utf-8'));
    } else {
      downloadTextFile(`acta_proyecto_${summary.projectId}_${dateStr}.md`, md, 'text/markdown;charset=utf-8');
    }
  }

  function downloadMarkdown() {
    const md = ProjectSummary.exportProjectSummaryMarkdown(summary);
    downloadTextFile(`acta_proyecto_${summary.projectId}_${dateStr}.md`, md, 'text/markdown;charset=utf-8');
  }

  return (
    <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal-card modal-card-wide">
        <div className="modal-header">
          <div>
            <h3>📈 Resumen Ejecutivo — {summary.projectName}</h3>
            {summary.projectDescription && (
              <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 2 }}>
                {summary.projectDescription}
              </div>
            )}
          </div>
          <button type="button" className="btn btn-sm btn-icon" onClick={onClose}>✕</button>
        </div>

        <div className="kpi-grid">
          <div className="kpi-card">
            <div className="kpi-value">{t.totalIterations}</div>
            <div className="kpi-label">Iteraciones totales</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-value" style={{ fontSize: 16 }}>
              {t.latestStatusInfo ? `${t.latestStatusInfo.icon} ${t.latestStatusInfo.label}` : '—'}
            </div>
            <div className="kpi-label">Estado última iteración</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-value" style={{ color: t.latestOpenBlockers > 0 ? 'var(--del-text)' : 'var(--add-text)' }}>
              {t.latestOpenBlockers} / {t.latestOpenQuestions}
            </div>
            <div className="kpi-label">Bloqueantes / Dudas abiertas</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-value">👥 {t.uniqueReviewers.length}</div>
            <div className="kpi-label">{t.totalResolved} hilo(s) resueltos</div>
          </div>
        </div>

        <div className="modal-scroll">
          <table className="project-summary-table">
            <thead>
              <tr>
                <th>Iteración</th>
                <th>Estado</th>
                <th>Docs</th>
                <th>Cambios</th>
                <th>Bloq.</th>
                <th>Dudas</th>
                <th>Sug.</th>
                <th>Resueltos</th>
                <th>Fecha</th>
              </tr>
            </thead>
            <tbody>
              {summary.rows.map((r) => (
                <tr
                  key={r.id}
                  title={`Clic para abrir ${r.id}`}
                  onClick={() => {
                    onSelectIteration(r.id);
                    onClose();
                  }}
                >
                  <td>
                    <strong style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>{r.id}</strong>
                    {r.isLatest && <span style={{ color: 'var(--accent)', marginLeft: 5, fontSize: 11 }}>★</span>}
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{r.title}</div>
                  </td>
                  <td>
                    <span className={`status-pill tone-${r.statusInfo.tone}`}>
                      {r.statusInfo.icon} {r.statusInfo.label}
                    </span>
                  </td>
                  <td>{r.docsCount}</td>
                  <td style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>
                    {r.isBaseline ? (
                      <span style={{ color: 'var(--accent)' }}>Base</span>
                    ) : (
                      <>
                        {r.changedFiles} · <span className="c-add">+{r.additions}</span>{' '}
                        <span className="c-del">-{r.deletions}</span>
                      </>
                    )}
                  </td>
                  <td>{r.openBlockers ? <span className="cat-badge cat-blocker">{r.openBlockers}</span> : '0'}</td>
                  <td>{r.openQuestions ? <span className="cat-badge cat-question">{r.openQuestions}</span> : '0'}</td>
                  <td>{r.openSuggestions}</td>
                  <td>{r.resolvedCount ? <span className="resolved-badge">{r.resolvedCount}</span> : '0'}</td>
                  <td style={{ fontSize: 12, color: 'var(--text-subtle)' }}>
                    {String(r.updatedAt || '').slice(0, 10) || '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="modal-actions" style={{ justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-sm" onClick={copyMarkdown}>
              📋 Copiar acta de proyecto
            </button>
            <button type="button" className="btn btn-sm btn-primary" onClick={downloadMarkdown}>
              📄 Descargar acta (.md)
            </button>
            {!isSnapshotMode && onEditProject && (
              <button type="button" className="btn btn-sm" onClick={onEditProject}>
                ✏️ Editar proyecto
              </button>
            )}
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose}>Cerrar</button>
        </div>
      </div>
    </div>
  );
}
