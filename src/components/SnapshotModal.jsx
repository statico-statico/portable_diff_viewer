import React, { useEffect, useState } from 'react';

export default function SnapshotModal({ open, defaultTitle, onClose, onConfirm }) {
  const [title, setTitle] = useState(defaultTitle || 'Informe de Cambios Documentales');
  const [note, setNote] = useState('');
  const [includeComments, setIncludeComments] = useState(true);
  const [includeAllIterations, setIncludeAllIterations] = useState(true);

  useEffect(() => {
    if (open) {
      setTitle(defaultTitle || 'Informe de Cambios Documentales');
    }
  }, [open, defaultTitle]);

  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal-card">
        <h3>📦 Exportar informe HTML autocontenido</h3>
        <p style={{ fontSize: 13, color: 'var(--text-muted)', margin: '8px 0 12px' }}>
          Genera un único archivo HTML con los documentos incrustados (esquema v2.0). Cualquier persona podrá abrirlo con doble clic sin seleccionar carpetas.
        </p>

        <div className="form-field">
          <label htmlFor="snap-title">Título del informe</label>
          <input
            id="snap-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>

        <div className="form-field">
          <label htmlFor="snap-note">Nota para los revisores (opcional)</label>
          <textarea
            id="snap-note"
            rows={3}
            placeholder="Ej: Por favor revisad la iteración 3 antes del viernes."
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 10 }}>
          <label className="toggle-label" style={{ color: 'var(--text)' }}>
            <input
              type="checkbox"
              checked={includeComments}
              onChange={(e) => setIncludeComments(e.target.checked)}
            />
            Incluir comentarios y progreso de revisión actuales
          </label>
          <label className="toggle-label" style={{ color: 'var(--text)' }}>
            <input
              type="checkbox"
              checked={includeAllIterations}
              onChange={(e) => setIncludeAllIterations(e.target.checked)}
            />
            Incluir todas las iteraciones del proyecto (historial navegable)
          </label>
        </div>

        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onConfirm({
              title: title.trim() || 'Informe de Cambios Documentales',
              note: note.trim(),
              includeComments,
              includeAllIterations
            })}
          >
            Descargar informe HTML
          </button>
        </div>
      </div>
    </div>
  );
}
