import React, { useEffect, useRef, useState } from 'react';

export default function AuthorModal({ open, initialAuthor, onSave, onClose }) {
  const [name, setName] = useState(initialAuthor || '');
  const inputRef = useRef(null);

  useEffect(() => {
    if (open) {
      setName(initialAuthor || '');
      setTimeout(() => {
        if (inputRef.current) inputRef.current.focus();
      }, 20);
    }
  }, [open, initialAuthor]);

  if (!open) return null;

  function handleSubmit(e) {
    e.preventDefault();
    const val = name.trim();
    if (!val) return;
    onSave(val);
  }

  return (
    <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form className="modal-card" onSubmit={handleSubmit}>
        <h3>👤 Nombre del revisor/a</h3>
        <p style={{ fontSize: 13, color: 'var(--text-muted)', margin: '8px 0 12px' }}>
          Se guardará en tus comentarios y en el nombre del fichero JSON (<code style={{ fontFamily: 'var(--font-mono)' }}>feedback_tu_nombre.json</code>) para no pisar el feedback de otros compañeros.
        </p>
        <div className="form-field">
          <label htmlFor="modal-author-input">Tu nombre o usuario</label>
          <input
            ref={inputRef}
            id="modal-author-input"
            type="text"
            placeholder="Ej: Ana Gómez"
            maxLength={60}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button type="submit" className="btn btn-primary">Guardar nombre</button>
        </div>
      </form>
    </div>
  );
}
