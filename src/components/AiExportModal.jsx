import React, { useMemo, useState } from 'react';
import { DiffEngine } from '../core/diffEngine.js';
import { FeedbackManager } from '../core/feedbackManager.js';
import { CommentRelocator } from '../core/commentRelocator.js';
import { downloadTextFile } from '../utils/uiHelpers.js';

function getExportSpec(fmt) {
  if (fmt === 'json') return { ext: 'json', mime: 'application/json;charset=utf-8' };
  if (fmt === 'criticmarkup') return { ext: 'critic.md', mime: 'text/markdown;charset=utf-8' };
  if (fmt === 'unified_diff') return { ext: 'diff', mime: 'text/plain;charset=utf-8' };
  return { ext: 'md', mime: 'text/markdown;charset=utf-8' };
}

export default function AiExportModal({
  open,
  feedbackMgr,
  feedbackVersion,
  comparisonFiles,
  activeFile,
  reportMeta,
  onClose,
  onNotify
}) {
  const [onlyOpen, setOnlyOpen] = useState(true);
  const [includeApprovals, setIncludeApprovals] = useState(false);
  const [includeProtocol, setIncludeProtocol] = useState(true);
  const [format, setFormat] = useState('markdown');

  const previewText = useMemo(() => {
    if (!open || !feedbackMgr) return '';
    if (format === 'criticmarkup') {
      if (!activeFile) {
        return 'Selecciona un archivo en el panel izquierdo para exportarlo en CriticMarkup.';
      }
      const fComments = feedbackMgr.getComments({ onlyRoot: true }).filter(
        (c) => c.file === activeFile.path || (activeFile.oldPath && c.file === activeFile.oldPath)
      );
      const rMap = CommentRelocator.relocateCommentsForFile(fComments, activeFile);
      return FeedbackManager.exportCriticMarkup(activeFile, fComments, rMap, {
        onlyOpen,
        isResolvedFn: (id) => feedbackMgr.isCommentResolved(id)
      });
    }
    if (format === 'unified_diff') {
      const files = (comparisonFiles || []).filter((f) => f.status !== 'unchanged' && f.status !== 'baseline');
      const patches = files.map((f) => DiffEngine.exportUnifiedDiff(f)).filter(Boolean);
      return patches.length > 0 ? patches.join('\n\n') : '# No hay diferencias que exportar.';
    }
    return feedbackMgr.exportAiRevisionPack({
      onlyOpen,
      includeApprovals,
      includeProtocol,
      format: format === 'json' ? 'json' : 'markdown',
      reportMeta
    });
  }, [open, feedbackMgr, feedbackVersion, comparisonFiles, activeFile, onlyOpen, includeApprovals, includeProtocol, format, reportMeta]);

  if (!open) return null;

  function copyPack() {
    const spec = getExportSpec(format);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(previewText)
        .then(() => onNotify('Paquete de revisión IA copiado al portapapeles.'))
        .catch(() => downloadTextFile(`revision_ia.${spec.ext}`, previewText, spec.mime));
    } else {
      downloadTextFile(`revision_ia.${spec.ext}`, previewText, spec.mime);
    }
  }

  function downloadPack() {
    const spec = getExportSpec(format);
    const dateStr = new Date().toISOString().slice(0, 10);
    downloadTextFile(`revision_ia_${dateStr}.${spec.ext}`, previewText, spec.mime);
  }

  return (
    <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal-card modal-card-wide">
        <div className="modal-header">
          <h3>🤖 Exportar paquete de revisión para IA</h3>
          <button type="button" className="btn btn-sm btn-icon" onClick={onClose}>✕</button>
        </div>
        <p style={{ fontSize: 12.5, color: 'var(--text-muted)', margin: '0 0 10px' }}>
          Genera un resumen estructurado con anclas, cambios propuestos, parche Unified Diff o CriticMarkup para que tu asistente IA cree y edite la siguiente iteración sin que <code>comparador.html</code> modifique tus archivos.
        </p>

        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
          <label className="toggle-label" style={{ color: 'var(--text)' }}>
            <input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} />
            Solo hilos pendientes
          </label>
          <label className="toggle-label" style={{ color: 'var(--text)' }}>
            <input
              type="checkbox"
              disabled={format === 'unified_diff' || format === 'criticmarkup'}
              checked={includeApprovals}
              onChange={(e) => setIncludeApprovals(e.target.checked)}
            />
            Incluir aprobaciones
          </label>
          <label className="toggle-label" style={{ color: 'var(--text)' }}>
            <input
              type="checkbox"
              disabled={format !== 'markdown'}
              checked={includeProtocol}
              onChange={(e) => setIncludeProtocol(e.target.checked)}
            />
            Incluir protocolo de iteración para la IA
          </label>
          <select
            id="sel-ai-format"
            className="select-control"
            style={{ marginLeft: 'auto', padding: '4px 8px', fontSize: 12 }}
            value={format}
            onChange={(e) => setFormat(e.target.value)}
          >
            <option value="markdown">Markdown (Prompt IA)</option>
            <option value="json">JSON estructurado</option>
            <option value="unified_diff">Unified Diff (.diff)</option>
            <option value="criticmarkup">CriticMarkup (.critic.md)</option>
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
