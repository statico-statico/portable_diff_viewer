import React, { useMemo, useState } from 'react';
import { downloadTextFile } from '../utils/uiHelpers.js';

export default function AiExportModal({ open, feedbackMgr, feedbackVersion, reportMeta, onClose, onNotify }) {
  const [onlyOpen, setOnlyOpen] = useState(true);
  const [includeApprovals, setIncludeApprovals] = useState(false);
  const [includeProtocol, setIncludeProtocol] = useState(true);
  const [format, setFormat] = useState('markdown');

  const previewText = useMemo(() => {
    if (!open || !feedbackMgr) return '';
    return feedbackMgr.exportAiRevisionPack({
      onlyOpen,
      includeApprovals,
      includeProtocol,
      format,
      reportMeta
    });
  }, [open, feedbackMgr, feedbackVersion, onlyOpen, includeApprovals, includeProtocol, format, reportMeta]);

  if (!open) return null;

  function copyPack() {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(previewText)
        .then(() => onNotify('Paquete de revisión IA copiado al portapapeles.'))
        .catch(() => {
          const ext = format === 'json' ? 'json' : 'md';
          downloadTextFile(`revision_ia.${ext}`, previewText, 'text/plain;charset=utf-8');
        });
    } else {
      const ext = format === 'json' ? 'json' : 'md';
      downloadTextFile(`revision_ia.${ext}`, previewText, 'text/plain;charset=utf-8');
    }
  }

  function downloadPack() {
    const ext = format === 'json' ? 'json' : 'md';
    const dateStr = new Date().toISOString().slice(0, 10);
    const mime = ext === 'json' ? 'application/json;charset=utf-8' : 'text/markdown;charset=utf-8';
    downloadTextFile(`revision_ia_${dateStr}.${ext}`, previewText, mime);
  }

  return (
    <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal-card modal-card-wide">
        <div className="modal-header">
          <h3>🤖 Exportar paquete de revisión para IA</h3>
          <button type="button" className="btn btn-sm btn-icon" onClick={onClose}>✕</button>
        </div>
        <p style={{ fontSize: 12.5, color: 'var(--text-muted)', margin: '0 0 10px' }}>
          Genera un resumen estructurado con anclas, cambios propuestos e hilos abiertos para que tu asistente IA cree y edite la siguiente iteración sin que <code>comparador.html</code> modifique tus archivos.
        </p>

        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
          <label className="toggle-label" style={{ color: 'var(--text)' }}>
            <input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} />
            Solo hilos pendientes
          </label>
          <label className="toggle-label" style={{ color: 'var(--text)' }}>
            <input type="checkbox" checked={includeApprovals} onChange={(e) => setIncludeApprovals(e.target.checked)} />
            Incluir aprobaciones
          </label>
          <label className="toggle-label" style={{ color: 'var(--text)' }}>
            <input
              type="checkbox"
              disabled={format === 'json'}
              checked={includeProtocol}
              onChange={(e) => setIncludeProtocol(e.target.checked)}
            />
            Incluir protocolo de iteración para la IA
          </label>
          <select
            className="select-control"
            style={{ marginLeft: 'auto', padding: '4px 8px', fontSize: 12 }}
            value={format}
            onChange={(e) => setFormat(e.target.value)}
          >
            <option value="markdown">Markdown (Prompt IA)</option>
            <option value="json">JSON estructurado</option>
          </select>
        </div>

        <textarea
          readOnly
          rows={16}
          style={{
            width: '100%',
            padding: 10,
            border: '1px solid var(--border)',
            borderRadius: 6,
            background: 'var(--bg)',
            color: 'var(--text)',
            fontFamily: 'var(--font-mono)',
            fontSize: 12,
            resize: 'vertical'
          }}
          value={previewText}
        />

        <div className="modal-actions" style={{ justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-sm btn-primary" onClick={copyPack}>
              📋 Copiar para IA
            </button>
            <button type="button" className="btn btn-sm btn-success" onClick={downloadPack}>
              ⬇ Descargar archivo
            </button>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose}>Cerrar</button>
        </div>
      </div>
    </div>
  );
}
