import React from 'react';

export default function ApprovalGateModal({
  open,
  iterationTitle,
  blockers,
  onClose,
  onReviewBlockers,
  onJumpToBlocker,
  onForceApprove
}) {
  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal-card modal-card-wide" style={{ maxWidth: 660 }}>
        <div className="modal-header">
          <h3>⚠️ Bloqueantes pendientes antes de aprobar</h3>
          <button type="button" className="btn btn-sm btn-icon" onClick={onClose}>✕</button>
        </div>

        <div className="gate-warning-banner">
          La iteración <strong>{iterationTitle}</strong> todavía tiene{' '}
          <strong>{blockers.length}</strong> hilo(s) bloqueante(s) sin resolver.
        </div>

        <p style={{ fontSize: 13, color: 'var(--text-muted)', margin: '0 0 10px' }}>
          Revisa y resuelve los siguientes puntos críticos antes de marcarla como <strong>✅ Aprobada</strong>, o confirma si deseas aprobarla bajo tu responsabilidad.
        </p>

        <div className="gate-blocker-list">
          {blockers.map((b) => (
            <div
              key={b.id}
              className="gate-blocker-item"
              title="Clic para abrir este bloqueante"
              onClick={() => onJumpToBlocker(b)}
            >
              <div className="gate-blocker-head">
                <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 700 }}>
                  {b.file}{b.lineNumber ? ` : L${b.lineNumber}` : ''}
                </span>
                <span style={{ color: 'var(--text-subtle)' }}>
                  {b.author}{b.inheritedFrom ? ` · heredado de ${b.inheritedFrom}` : ''}
                </span>
              </div>
              <div style={{ fontSize: 13 }}>{b.text}</div>
            </div>
          ))}
        </div>

        <div className="modal-actions" style={{ justifyContent: 'space-between' }}>
          <button type="button" className="btn btn-sm" onClick={onReviewBlockers}>
            🔍 Revisar bloqueantes
          </button>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-sm" onClick={onClose}>
              Cancelar
            </button>
            <button type="button" className="btn btn-sm btn-warning" onClick={onForceApprove}>
              Aprobar de todos modos
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
