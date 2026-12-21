import React, { useEffect, useState } from 'react';
import { ProjectLoader } from '../core/projectLoader.js';

export default function ProjectMetaModal({
  open,
  mode, // 'edit' | 'create'
  initialProject,
  onClose,
  onSubmit
}) {
  const isCreate = mode === 'create';
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [description, setDescription] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    if (isCreate) {
      setName('');
      setSlug('');
      setSlugTouched(false);
      setDescription('');
    } else if (initialProject) {
      setName(initialProject.name || '');
      setSlug(initialProject.id || '');
      setSlugTouched(true);
      setDescription(initialProject.description || '');
    }
  }, [open, isCreate, initialProject]);

  if (!open) return null;

  function handleNameChange(val) {
    setName(val);
    if (isCreate && !slugTouched) {
      setSlug(ProjectLoader.slugifyProjectName(val));
    }
  }

  function handleSubmit(e) {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      setError('El nombre del proyecto es obligatorio.');
      return;
    }
    const cleanSlug = isCreate ? (slug.trim().toLowerCase() || ProjectLoader.slugifyProjectName(cleanName)) : initialProject.id;
    if (isCreate && !ProjectLoader.isValidProjectSlug(cleanSlug)) {
      setError('Nombre de carpeta inválido: usa solo minúsculas, números, guiones o guiones bajos.');
      return;
    }
    onSubmit({ name: cleanName, slug: cleanSlug, description: description.trim() });
  }

  return (
    <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <form className="modal-card" onSubmit={handleSubmit}>
        <div className="modal-header">
          <h3>{isCreate ? '✨ Nuevo proyecto' : '✏️ Editar proyecto'}</h3>
          <button type="button" className="btn btn-sm btn-icon" onClick={onClose}>✕</button>
        </div>

        <div className="form-field">
          <label htmlFor="proj-meta-name">Nombre del proyecto</label>
          <input
            id="proj-meta-name"
            type="text"
            placeholder="Ej: Manual de Seguridad 2027"
            maxLength={80}
            value={name}
            onChange={(e) => handleNameChange(e.target.value)}
            autoFocus
          />
        </div>

        <div className="form-field">
          <label htmlFor="proj-meta-slug">Carpeta del proyecto</label>
          <input
            id="proj-meta-slug"
            type="text"
            disabled={!isCreate}
            placeholder="manual-de-seguridad-2027"
            value={slug}
            onChange={(e) => {
              setSlugTouched(true);
              setSlug(e.target.value);
            }}
            style={{ fontFamily: 'var(--font-mono)' }}
          />
          {isCreate && (
            <span style={{ fontSize: 11.5, color: 'var(--text-subtle)' }}>
              Se creará <code>{slug || 'nuevo-proyecto'}/iteracion_1/</code> con <code>project.json</code>, <code>iteration.json</code> y <code>feedback/</code>.
            </span>
          )}
        </div>

        <div className="form-field">
          <label htmlFor="proj-meta-desc">Descripción</label>
          <textarea
            id="proj-meta-desc"
            rows={3}
            placeholder="Describe el alcance o equipo responsable de este proyecto..."
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>

        {error && (
          <div className="gate-warning-banner" style={{ marginBottom: 8, padding: '7px 10px', fontSize: 12 }}>
            {error}
          </div>
        )}

        <div className="modal-actions">
          <button type="button" className="btn btn-sm" onClick={onClose}>Cancelar</button>
          <button type="submit" className="btn btn-sm btn-primary">
            {isCreate ? '✨ Crear proyecto' : '💾 Guardar project.json'}
          </button>
        </div>
      </form>
    </div>
  );
}
