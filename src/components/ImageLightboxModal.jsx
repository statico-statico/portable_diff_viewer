import React, { useEffect, useRef, useState } from 'react';

export default function ImageLightboxModal({ image, onClose }) {
  const canCompare = Boolean(image && image.beforeSrc && image.afterSrc);
  const [mode, setMode] = useState('slider'); // 'slider' | 'onion' | 'side'
  const [splitPos, setSplitPos] = useState(50);
  const [opacity, setOpacity] = useState(50);
  const stageRef = useRef(null);
  const draggingRef = useRef(false);

  useEffect(() => {
    if (image) {
      setMode('slider');
      setSplitPos(50);
      setOpacity(50);
    }
  }, [image]);

  if (!image) return null;

  function updateSplitFromClientX(clientX) {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (!rect.width) return;
    const pct = Math.max(0, Math.min(100, Math.round(((clientX - rect.left) / rect.width) * 100)));
    setSplitPos(pct);
  }

  function handlePointerDown(e) {
    if (mode !== 'slider') return;
    draggingRef.current = true;
    if (e.currentTarget && e.currentTarget.setPointerCapture) {
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
    }
    updateSplitFromClientX(e.clientX);
  }

  function handlePointerMove(e) {
    if (!draggingRef.current || mode !== 'slider') return;
    updateSplitFromClientX(e.clientX);
  }

  function handlePointerUp() {
    draggingRef.current = false;
  }

  return (
    <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal-card${canCompare ? ' img-compare-modal' : ''}`} style={{ maxWidth: '92vw', width: 'auto', display: 'flex', flexDirection: 'column', gap: 10, alignItems: 'center' }}>
        <div className="img-compare-header">
          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>
            {image.caption || 'Vista previa de imagen'}
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {canCompare && (
              <div className="segmented" role="tablist" aria-label="Modo de comparación de imágenes">
                <button
                  type="button"
                  className={mode === 'slider' ? 'active' : ''}
                  onClick={() => setMode('slider')}
                >
                  Cortina
                </button>
                <button
                  type="button"
                  className={mode === 'onion' ? 'active' : ''}
                  onClick={() => setMode('onion')}
                >
                  Superposición
                </button>
                <button
                  type="button"
                  className={mode === 'side' ? 'active' : ''}
                  onClick={() => setMode('side')}
                >
                  Lado a lado
                </button>
              </div>
            )}
            <button type="button" className="btn btn-sm btn-icon" onClick={onClose}>✕</button>
          </div>
        </div>

        {!canCompare && (
          <img className="lightbox-img" src={image.src} alt={image.alt || ''} />
        )}

        {canCompare && mode === 'slider' && (
          <>
            <div
              ref={stageRef}
              className="img-compare-stage"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
            >
              <img
                className="lightbox-img img-compare-after"
                src={image.afterSrc}
                alt={image.alt || ''}
                draggable={false}
              />
              <div
                className="img-compare-before-clip"
                style={{ clipPath: `inset(0 ${100 - splitPos}% 0 0)` }}
              >
                <img
                  className="lightbox-img img-compare-before"
                  src={image.beforeSrc}
                  alt={image.alt || ''}
                  draggable={false}
                />
              </div>
              <div className="img-compare-divider" style={{ left: `${splitPos}%` }} aria-hidden="true">
                <span className="img-compare-handle">↔</span>
              </div>
              <span className="img-compare-badge is-before">{image.beforeLabel || 'Base'}</span>
              <span className="img-compare-badge is-after">{image.afterLabel || 'Actual'}</span>
            </div>

            <div className="img-compare-controls">
              <span className="img-compare-ctrl-label">{image.beforeLabel || 'Base'}</span>
              <input
                type="range"
                className="img-compare-range"
                min={0}
                max={100}
                value={splitPos}
                aria-label="Posición de la cortina comparadora"
                onChange={(e) => setSplitPos(Number(e.target.value))}
              />
              <span className="img-compare-ctrl-label">{image.afterLabel || 'Actual'}</span>
              <span className="img-compare-pct">{splitPos}%</span>
              <div style={{ display: 'flex', gap: 4 }}>
                <button type="button" className="btn btn-sm" onClick={() => setSplitPos(0)}>0%</button>
                <button type="button" className="btn btn-sm" onClick={() => setSplitPos(50)}>50%</button>
                <button type="button" className="btn btn-sm" onClick={() => setSplitPos(100)}>100%</button>
              </div>
            </div>
          </>
        )}

        {canCompare && mode === 'onion' && (
          <>
            <div className="img-compare-stage is-onion">
              <img
                className="lightbox-img img-compare-after"
                src={image.beforeSrc}
                alt={image.alt || ''}
                draggable={false}
              />
              <img
                className="lightbox-img img-compare-overlay"
                src={image.afterSrc}
                alt={image.alt || ''}
                style={{ opacity: opacity / 100 }}
                draggable={false}
              />
              <span className="img-compare-badge is-before">{image.beforeLabel || 'Base'}</span>
              <span className="img-compare-badge is-after">{image.afterLabel || 'Actual'} ({opacity}%)</span>
            </div>

            <div className="img-compare-controls">
              <span className="img-compare-ctrl-label">Base</span>
              <input
                type="range"
                className="img-compare-opacity-range"
                min={0}
                max={100}
                value={opacity}
                aria-label="Opacidad de la versión actual"
                onChange={(e) => setOpacity(Number(e.target.value))}
              />
              <span className="img-compare-ctrl-label">Actual</span>
              <span className="img-compare-pct">{opacity}%</span>
            </div>
          </>
        )}

        {canCompare && mode === 'side' && (
          <div className="img-compare-side-grid">
            <div className="img-compare-side-col">
              <div className="img-compare-side-label">{image.beforeLabel || 'Base'}</div>
              <img className="lightbox-img" src={image.beforeSrc} alt={image.alt || ''} />
            </div>
            <div className="img-compare-side-col">
              <div className="img-compare-side-label">{image.afterLabel || 'Actual'}</div>
              <img className="lightbox-img" src={image.afterSrc} alt={image.alt || ''} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
