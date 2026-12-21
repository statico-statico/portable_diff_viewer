import React from 'react';
import { SHORTCUTS_LIST } from '../hooks/useKeyboardShortcuts.js';

export default function KeyboardShortcutsModal({ open, onClose }) {
  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal-card shortcuts-modal" role="dialog" aria-modal="true" aria-labelledby="shortcuts-modal-title">
        <div className="modal-header">
          <h3 id="shortcuts-modal-title">⌨️ Atajos de teclado</h3>
          <button type="button" className="btn btn-sm btn-icon" onClick={onClose}>✕</button>
        </div>

        <div className="shortcuts-groups">
          {SHORTCUTS_LIST.map((section) => (
            <div key={section.group} className="shortcuts-group">
              <div className="shortcuts-group-title">{section.group}</div>
              {section.items.map((item) => (
                <div key={item.keys} className="shortcut-row">
                  <span>{item.label}</span>
                  <kbd className="shortcut-kbd">{item.keys}</kbd>
                </div>
              ))}
            </div>
          ))}
        </div>

        <div className="shortcuts-tips">
          <strong>Consejos rápidos:</strong>
          <ul>
            <li>En <strong>Visual Markdown</strong>, selecciona cualquier fragmento de texto para comentar o proponer un cambio en línea.</li>
            <li>Haz clic sobre una <strong>imagen modificada</strong> para abrir el comparador interactivo (cortina / opacidad / lado a lado).</li>
          </ul>
        </div>

        <div className="modal-actions">
          <button type="button" className="btn btn-sm btn-primary" onClick={onClose}>Cerrar</button>
        </div>
      </div>
    </div>
  );
}
