import React from 'react';
import { FeedbackManager } from '../core/feedbackManager.js';
import { downloadTextFile } from '../utils/uiHelpers.js';

const STATUS_LABELS = {
  modified: 'Modificado',
  renamed: 'Renombrado',
  added: 'Añadido',
  deleted: 'Eliminado',
  unchanged: 'Sin cambios',
  baseline: 'Base'
};

export default function StatusSummaryModal({
  open,
  summary,
  allComments,
  isCommentResolved,
  onClose,
  onSelectFile,
  onOpenAiExport,
  onNotify
}) {
  if (!open || !summary) return null;

  const t = summary.totals;
  const dateStr = new Date().toISOString().slice(0, 10);

  function exportCsv() {
    const csv = FeedbackManager.exportStatusSummaryCsv(summary);
    downloadTextFile(`resumen_revision_${dateStr}.csv`, csv, 'text/csv;charset=utf-8');
    onNotify('Resumen CSV exportado para Excel.');
  }

  function copyMd() {
    const md = FeedbackManager.exportStatusSummaryMarkdown(summary, allComments, isCommentResolved);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(md)
        .then(() => onNotify('Acta de revisión copiada en Markdown.'))
        .catch(() => downloadTextFile(`acta_revision_${dateStr}.md`, md, 'text/markdown;charset=utf-8'));
    } else {
      downloadTextFile(`acta_revision_${dateStr}.md`, md, 'text/markdown;charset=utf-8');
    }
  }

  function downloadMd() {
    const md = FeedbackManager.exportStatusSummaryMarkdown(summary, allComments, isCommentResolved);
    downloadTextFile(`acta_revision_${dateStr}.md`, md, 'text/markdown;charset=utf-8');
  }

  return (
    <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal-card modal-card-wide">
        <div className="modal-header">
          <h3>📊 Resumen de Estado de Revisión (Semáforo)</h3>
          <button type="button" className="btn btn-sm btn-icon" onClick={onClose}>✕</button>
        </div>

        <div className="kpi-grid">
          <div className="kpi-card">
            <div className="kpi-value">{t.totalFiles}</div>
            <div className="kpi-label">Documentos totales</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-value" style={{ color: 'var(--add-text)' }}>🟢 {t.readyFiles}</div>
            <div className="kpi-label">Listos (sin bloq./dudas)</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-value" style={{ color: 'var(--del-text)' }}>🔴 {t.blockerFiles}</div>
            <div className="kpi-label">Con bloqueantes</div>
          </div>
          <div className="kpi-card">
            <div className="kpi-value">💬 {t.totalComments}</div>
            <div className="kpi-label">{t.uniqueReviewers.length} participante(s)</div>
          </div>
        </div>

        <div className="modal-scroll">
          <table className="summary-table">
            <thead>
              <tr>
                <th>Semáforo</th>
                <th>Archivo</th>
                <th>Estado doc</th>
                <th>Revisado por</th>
                <th>Bloq.</th>
                <th>Dudas</th>
                <th>Sug.</th>
                <th>Aprob.</th>
                <th>Resueltos</th>
              </tr>
            </thead>
            <tbody>
              {summary.rows.map((r) => (
                <tr key={r.path} title={`Clic para abrir ${r.path}`} onClick={() => onSelectFile(r.path)}>
                  <td><strong>{r.semaphore.icon} {r.semaphore.label}</strong></td>
                  <td style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}>{r.path}</td>
                  <td>{STATUS_LABELS[r.status] || r.status}</td>
                  <td>
                    {r.reviewers.length
                      ? r.reviewers.join(', ')
                      : <span style={{ color: 'var(--text-subtle)' }}>Pendiente</span>}
                  </td>
                  <td>{r.counts.blocker ? <span className="cat-badge cat-blocker">{r.counts.blocker}</span> : '0'}</td>
                  <td>{r.counts.question ? <span className="cat-badge cat-question">{r.counts.question}</span> : '0'}</td>
                  <td>{r.counts.suggestion}</td>
                  <td>{r.counts.approval}</td>
                  <td>{r.counts.resolved ? <span className="resolved-badge">{r.counts.resolved}</span> : '0'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="modal-actions" style={{ justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-sm btn-success" onClick={exportCsv}>
              📥 Exportar CSV (Excel)
            </button>
            <button type="button" className="btn btn-sm" onClick={copyMd}>
              📋 Copiar acta Markdown
            </button>
            <button type="button" className="btn btn-sm" onClick={downloadMd}>
              📄 Descargar acta (.md)
            </button>
            <button type="button" className="btn btn-sm btn-primary" onClick={onOpenAiExport}>
              🤖 Exportar para IA
            </button>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose}>Cerrar</button>
        </div>
      </div>
    </div>
  );
}
