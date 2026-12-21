import React, { useEffect, useState } from 'react';
import { IterationModel } from '../core/iterationModel.js';
import { formatShortDate } from '../utils/uiHelpers.js';

export default function IterationModal({
  open,
  project,
  activeIteration,
  isSnapshotMode,
  onClose,
  onSaveMeta,
  onSelectIteration
}) {
  const [title, setTitle] = useState('');
  const [status, setStatus] = useState('in_review');
  const [description, setDescription] = useState('');

  useEffect(() => {
    if (open && activeIteration) {
      setTitle(activeIteration.meta.title || '');
      setStatus(activeIteration.meta.status || 'in_review');
      setDescription(activeIteration.meta.description || '');
    }
  }, [open, activeIteration]);

  if (!open || !project || !activeIteration) return null;

  function handleSubmit(e) {
    e.preventDefault();
    onSaveMeta(activeIteration.id, {
      ...activeIteration.meta,
      title: title.trim() || `Iteración ${activeIteration.number}`,
      status,
      description: description.trim()
    });
  }

  return (
    <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal-card modal-card-wide">
        <div className="modal-header">
          <h3>🗂️ Gestión e historial de iteraciones — {project.name}</h3>
          <button type="button" className="btn btn-sm btn-icon" onClick={onClose}>✕</button>
        </div>

        <div className="iteration-modal-grid">
          <form onSubmit={handleSubmit}>
            <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 10, textTransform: 'uppercase', letterSpacing: '0.03em' }}>
              Iteración activa: <code>{activeIteration.id}</code>
            </div>

            <div className="form-field">
              <label htmlFor="iter-meta-title">Título</label>
              <input
                id="iter-meta-title"
                type="text"
                disabled={isSnapshotMode}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>

            <div className="form-field">
              <label htmlFor="iter-meta-status">Estado de la iteración</label>
              <select
                id="iter-meta-status"
                disabled={isSnapshotMode}
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              >
                {IterationModel.ITERATION_STATUS_ORDER.map((k) => {
                  const info = IterationModel.ITERATION_STATUSES[k];
                  return (
                    <option key={k} value={k}>
                      {info.icon} {info.label} — {info.description}
                    </option>
                  );
                })}
              </select>
            </div>

            <div className="form-field">
              <label htmlFor="iter-meta-desc">Notas / objetivo de la iteración</label>
              <textarea
                id="iter-meta-desc"
                rows={4}
                disabled={isSnapshotMode}
                placeholder="Resume qué se revisa o qué cambios incluye esta iteración..."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>

            {activeIteration.meta.updatedAt && (
              <div style={{ fontSize: 12, color: 'var(--text-subtle)', marginBottom: 10 }}>
                Última actualización: {formatShortDate(activeIteration.meta.updatedAt)}
                {activeIteration.meta.updatedBy ? ` por ${activeIteration.meta.updatedBy}` : ''}
              </div>
            )}

            <div className="modal-actions" style={{ justifyContent: 'flex-start' }}>
              {!isSnapshotMode && (
                <button type="submit" className="btn btn-primary btn-sm">
                  💾 Guardar iteration.json
                </button>
              )}
              <button type="button" className="btn btn-sm" onClick={onClose}>
                Cerrar
              </button>
            </div>
          </form>

          <div>
            <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 10, textTransform: 'uppercase', letterSpacing: '0.03em' }}>
              Línea temporal ({project.iterations.length})
            </div>

            <div className="iteration-timeline-list">
              {project.iterations.slice().reverse().map((it) => {
                const st = IterationModel.getIterationStatusInfo(it.meta.status);
                const isActive = it.id === activeIteration.id;
                const isLatest = it.id === project.iterations[project.iterations.length - 1].id;
                const docsCount = Object.keys(it.textMap || {}).length;
                const fbCount = (it.feedbackJsonEntries || []).length;

                return (
                  <div
                    key={it.id}
                    className={`timeline-item${isActive ? ' is-active' : ''}`}
                    onClick={() => {
                      onSelectIteration(it.id);
                      onClose();
                    }}
                  >
                    <div className="timeline-item-head">
                      <strong style={{ fontSize: 13 }}>
                        {it.meta.title} {isLatest && <span style={{ color: 'var(--accent)', fontSize: 11 }}>★ Última</span>}
                      </strong>
                      <span className={`status-pill tone-${st.tone}`}>
                        {st.icon} {st.label}
                      </span>
                    </div>
                    {it.meta.description && (
                      <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 5 }}>
                        {it.meta.description}
                      </div>
                    )}
                    <div className="timeline-item-meta">
                      <span><code>{it.id}</code></span>
                      <span>📄 {docsCount} docs</span>
                      <span>💬 {fbCount} JSON</span>
                      {it.meta.updatedAt && <span>{formatShortDate(it.meta.updatedAt)}</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
