import React, { useRef, useState } from 'react';
import { ProjectLoader } from '../core/projectLoader.js';

export default function LandingView({
  author,
  onAuthorChange,
  onToggleTheme,
  onWorkspaceLoaded,
  onVirtualWorkspaceLoaded,
  onError
}) {
  const inputRef = useRef(null);
  const singleFileInputRef = useRef(null);
  const twoBeforeInputRef = useRef(null);
  const twoAfterInputRef = useRef(null);
  const [dragOver, setDragOver] = useState(false);
  const [showTwoFiles, setShowTwoFiles] = useState(false);
  const [twoBefore, setTwoBefore] = useState(null);
  const [twoAfter, setTwoAfter] = useState(null);
  const [loadingProgress, setLoadingProgress] = useState(null); // { loaded, total, imagesDeferred }

  async function pickFolder() {
    if (loadingProgress) return;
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
        setLoadingProgress({ loaded: 0, total: 0, imagesDeferred: 0 });
        try {
          const entries = await ProjectLoader.readFromDirectoryHandle(handle, '', {
            lazyAssets: true,
            onProgress: (p) => setLoadingProgress(p)
          });
          onWorkspaceLoaded(entries, handle);
          return;
        } catch (e) {
          onError(`No se pudo leer la carpeta seleccionada: ${e.message}`);
          return;
        } finally {
          setLoadingProgress(null);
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
    if (loadingProgress) return;
    const dt = e.dataTransfer;
    if (!dt) return;

    const items = dt.items;
    if (items && items.length > 0) {
      const firstItem = items[0];
      if (typeof firstItem.getAsFileSystemHandle === 'function') {
        try {
          const handle = await firstItem.getAsFileSystemHandle();
          if (handle && handle.kind === 'directory') {
            setLoadingProgress({ loaded: 0, total: 0, imagesDeferred: 0 });
            try {
              const entries = await ProjectLoader.readFromDirectoryHandle(handle, '', {
                lazyAssets: true,
                onProgress: (p) => setLoadingProgress(p)
              });
              onWorkspaceLoaded(entries, handle);
              return;
            } finally {
              setLoadingProgress(null);
            }
          }
        } catch {}
      }
      if (typeof firstItem.webkitGetAsEntry === 'function') {
        setLoadingProgress({ loaded: 0, total: 0, imagesDeferred: 0 });
        try {
          const allEntries = [];
          for (let i = 0; i < items.length; i++) {
            const entry = items[i].webkitGetAsEntry();
            if (entry) {
              const sub = await ProjectLoader.readFromWebkitEntry(entry, '', {
                lazyAssets: true,
                onProgress: (p) => setLoadingProgress(p)
              });
              for (let j = 0; j < sub.length; j++) allEntries.push(sub[j]);
            }
          }
          if (allEntries.length > 0) {
            onWorkspaceLoaded(allEntries, null);
            return;
          }
        } finally {
          setLoadingProgress(null);
        }
      }
    }

    if (dt.files && dt.files.length > 0) {
      setLoadingProgress({ loaded: 0, total: dt.files.length, imagesDeferred: 0 });
      try {
        const fEntries = await ProjectLoader.readFromFileList(dt.files, false, {
          lazyAssets: true,
          onProgress: (p) => setLoadingProgress(p)
        });
        onWorkspaceLoaded(fEntries, null);
      } finally {
        setLoadingProgress(null);
      }
    }
  }

  async function handleFileInput(e) {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setLoadingProgress({ loaded: 0, total: files.length, imagesDeferred: 0 });
    try {
      const entries = await ProjectLoader.readFromFileList(files, false, {
        lazyAssets: true,
        onProgress: (p) => setLoadingProgress(p)
      });
      onWorkspaceLoaded(entries, null);
    } finally {
      setLoadingProgress(null);
    }
  }

  async function handleSingleDraftFile(e) {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const text = await file.text();
    const ws = ProjectLoader.buildProjectFromSingleFile({ name: file.name, text });
    if (onVirtualWorkspaceLoaded) onVirtualWorkspaceLoaded(ws);
  }

  async function handlePickTwoFile(side, e) {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const text = await file.text();
    if (side === 'before') setTwoBefore({ name: file.name, text });
    else setTwoAfter({ name: file.name, text });
  }

  function handleRunTwoFiles() {
    if (!twoBefore || !twoAfter) return;
    const ws = ProjectLoader.buildProjectFromTwoFiles(twoBefore, twoAfter);
    if (onVirtualWorkspaceLoaded) onVirtualWorkspaceLoaded(ws);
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
            disabled={Boolean(loadingProgress)}
            onClick={(e) => { e.stopPropagation(); pickFolder(); }}
          >
            {loadingProgress
              ? (loadingProgress.total > 0
                  ? `Leyendo archivos (${loadingProgress.loaded}/${loadingProgress.total})...`
                  : 'Explorando carpeta...')
              : 'Seleccionar carpeta'}
          </button>
          {loadingProgress && loadingProgress.imagesDeferred > 0 && (
            <p style={{ marginTop: 8, marginBottom: 0, fontSize: 12, color: 'var(--text-muted)' }}>
              {loadingProgress.imagesDeferred} imágenes se cargarán bajo demanda al abrir cada documento.
            </p>
          )}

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
        <input
          id="input-single-file"
          ref={singleFileInputRef}
          type="file"
          accept=".md,.markdown,.mdx,.txt,.json,.yml,.yaml"
          className="hidden"
          onChange={handleSingleDraftFile}
        />
        <input
          id="input-two-before"
          ref={twoBeforeInputRef}
          type="file"
          accept=".md,.markdown,.mdx,.txt"
          className="hidden"
          onChange={(e) => handlePickTwoFile('before', e)}
        />
        <input
          id="input-two-after"
          ref={twoAfterInputRef}
          type="file"
          accept=".md,.markdown,.mdx,.txt"
          className="hidden"
          onChange={(e) => handlePickTwoFile('after', e)}
        />

        <div className="landing-quick-actions">
          <button
            className="btn btn-sm"
            type="button"
            title="Abrir un único archivo Markdown en modo borrador para anotar comentarios"
            onClick={() => {
              if (singleFileInputRef.current) {
                singleFileInputRef.current.value = '';
                singleFileInputRef.current.click();
              }
            }}
          >
            📄 Revisar 1 archivo (.md)
          </button>
          <button
            className="btn btn-sm"
            type="button"
            title="Comparar dos archivos sueltos (antes vs después) sin crear carpetas"
            onClick={() => setShowTwoFiles((v) => !v)}
          >
            📄↔📄 Comparar 2 archivos
          </button>
        </div>

        {showTwoFiles && (
          <div className="two-files-panel">
            <span className="folder-chip">Antes: {twoBefore ? twoBefore.name : '(pendiente)'}</span>
            <button
              className="btn btn-sm"
              type="button"
              onClick={() => {
                if (twoBeforeInputRef.current) {
                  twoBeforeInputRef.current.value = '';
                  twoBeforeInputRef.current.click();
                }
              }}
            >
              Elegir Antes
            </button>
            <span className="folder-chip">Después: {twoAfter ? twoAfter.name : '(pendiente)'}</span>
            <button
              className="btn btn-sm"
              type="button"
              onClick={() => {
                if (twoAfterInputRef.current) {
                  twoAfterInputRef.current.value = '';
                  twoAfterInputRef.current.click();
                }
              }}
            >
              Elegir Después
            </button>
            <button
              className="btn btn-sm btn-primary"
              type="button"
              disabled={!twoBefore || !twoAfter}
              onClick={handleRunTwoFiles}
            >
              Comparar
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
