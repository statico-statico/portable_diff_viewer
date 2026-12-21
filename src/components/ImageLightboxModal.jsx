import React from 'react';

export default function ImageLightboxModal({ image, onClose }) {
  if (!image) return null;

  return (
    <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal-card" style={{ maxWidth: '92vw', width: 'auto', display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'center' }}>
        <div style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>
            {image.caption || 'Vista previa de imagen'}
          </span>
          <button type="button" className="btn btn-sm btn-icon" onClick={onClose}>✕</button>
        </div>
        <img className="lightbox-img" src={image.src} alt={image.alt || ''} />
      </div>
    </div>
  );
}
