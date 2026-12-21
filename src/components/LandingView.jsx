import React, { useRef, useState } from 'react';
import { ProjectLoader } from '../core/projectLoader.js';

export default function LandingView({
  author,
  onAuthorChange,
  onToggleTheme,
  onWorkspaceLoaded,
  onError
}) {
  const inputRef = useRef(null);
  const [dragOver, setDragOver] = useState(false);

  async function pickFolder() {
    if (typeof window.showDirectoryPicker === 'function') {
      let handle = null;
      try {
        handle = await window.showDirectoryPicker({ mode: 'readwrite' });
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        try {
          handle = await window.showDirectoryPicker({ mode: 'read' });
        } catch (err2) {
          if (err2 && err2.name === 'AbortError') return;
          handle = null;
        }
      }
      if (handle) {
        try {
          const entries = await ProjectLoader.readFromDirectoryHandle(handle, '');
          onWorkspaceLoaded(entries, handle);
          return;
        } catch (e) {
          onError(`No se pudo leer la carpeta seleccionada: ${e.message}`);
          return;
        }
      }
    }
    if (inputRef.current) {
      inputRef.current.value = '';
      inputRef.current.click();
    }
  }

  async function handleDrop(e) {
    e.preventDefault();
    setDragOver(false);
    const dt = e.dataTransfer;
    if (!dt) return;

    const items = dt.items;
    if (items && items.length > 0) {
      const firstItem = items[0];
      if (typeof firstItem.getAsFileSystemHandle === 'function') {
        try {
          const handle = await firstItem.getAsFileSystemHandle();
          if (handle && handle.kind === 'directory') {
            const entries = await ProjectLoader.readFromDirectoryHandle(handle, '');
            onWorkspaceLoaded(entries, handle);
            return;
          }
        } catch {}
      }
      if (typeof firstItem.webkitGetAsEntry === 'function') {
        const allEntries = [];
        for (let i = 0; i < items.length; i++) {
          const entry = items[i].webkitGetAsEntry();
          if (entry) {
            const sub = await ProjectLoader.readFromWebkitEntry(entry, '');
            for (let j = 0; j < sub.length; j++) allEntries.push(sub[j]);
          }
        }
        if (allEntries.length > 0) {
          onWorkspaceLoaded(allEntries, null);
          return;
        }
      }
    }

    if (dt.files && dt.files.length > 0) {
      const fEntries = await ProjectLoader.readFromFileList(dt.files, false);
      onWorkspaceLoaded(fEntries, null);
    }
  }

  async function handleFileInput(e) {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const entries = await ProjectLoader.readFromFileList(files, false);
    onWorkspaceLoaded(entries, null);
  }

  return (
    <section className="landing-view">
      <div className="landing-card">
        <div className="landing-header">
          <div>
            <span className="landing-brand-tag">v2.0 · Local &amp; Autocontenido</span>
            <h1 className="landing-title">Comparador Portable de Markdown</h1>
            <p className="landing-subtitle">
              Gestiona revisiones por <strong>proyecto</strong> e <strong>iteraciones</strong> con estados, comparativas visuales, comentarios colaborativos y snapshots HTML — 100% en tu navegador.
            </p>
          </div>
          <button className="btn btn-sm" type="button" onClick={onToggleTheme} title="Cambiar tema">
            🌓 Tema
          </button>
        </div>

        <div className="landing-meta-row">
          <div>
            <strong>👤 Tu nombre de revisor/a:</strong>{' '}
            <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>
              (se usará al guardar tus comentarios y estados)
            </span>
          </div>
          <input
            className="input-control"
            type="text"
            placeholder="Ej: Ana Gómez"
            maxLength={60}
            value={author}
            onChange={(e) => onAuthorChange(e.target.value)}
          />
        </div>

        <div
          className={`hero-dropzone${dragOver ? ' drag-over' : ''}`}
          tabIndex={0}
          role="button"
          aria-label="Abrir carpeta de proyectos o proyecto"
          onClick={pickFolder}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              pickFolder();
            }
          }}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
        >
          <span className="hero-icon">📂</span>
          <h2>Abrir carpeta de proyectos o un proyecto</h2>
          <p>
            Haz clic aquí o arrastra la carpeta raíz <code>proyectos/</code> (para elegir entre varios proyectos) o un proyecto concreto con <code>iteracion_1/</code>, <code>iteracion_2/</code>...
          </p>
          <button
            className="btn btn-primary"
            type="button"
            onClick={(e) => { e.stopPropagation(); pickFolder(); }}
          >
            Seleccionar carpeta
          </button>

          <div className="folder-structure-grid">
            <div className="folder-schema-card">
              <div className="folder-schema-title">Varios proyectos</div>
              <pre className="folder-schema-pre">{`proyectos/
├── proyecto_A/
│   ├── project.json
│   ├── iteracion_1/
│   └── iteracion_2/
└── proyecto_B/
    └── iteracion_1/`}</pre>
            </div>
            <div className="folder-schema-card">
              <div className="folder-schema-title">Estructura de cada iteración</div>
              <pre className="folder-schema-pre">{`iteracion_2/
├── iteration.json   (estado/título)
├── politica.md      (documentos)
├── img/             (imágenes)
└── feedback/
    └── feedback_ana.json`}</pre>
            </div>
          </div>
        </div>

        <input
          ref={inputRef}
          type="file"
          webkitdirectory=""
          directory=""
          multiple
          className="hidden"
          onChange={handleFileInput}
        />
      </div>
    </section>
  );
}
