import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ProjectLoader } from '../core/projectLoader.js';
import { MarkdownVisualDiff } from '../core/markdownVisualDiff.js';

function highlightSearchTermHtml(text, query) {
  const raw = String(text || '');
  const q = String(query || '').trim();
  if (!q) return MarkdownVisualDiff.escapeHtml(raw);
  const qNorm = ProjectLoader.stripAccents(q);
  const lowerRaw = raw.toLowerCase();
  const lowerQ = q.toLowerCase();
  let idx = lowerRaw.indexOf(lowerQ);
  if (idx !== -1) {
    let out = '';
    let pos = 0;
    while (idx !== -1) {
      out += MarkdownVisualDiff.escapeHtml(raw.slice(pos, idx));
      out += `<mark class="search-hit">${MarkdownVisualDiff.escapeHtml(raw.slice(idx, idx + q.length))}</mark>`;
      pos = idx + q.length;
      idx = lowerRaw.indexOf(lowerQ, pos);
    }
    return out + MarkdownVisualDiff.escapeHtml(raw.slice(pos));
  }
  if (ProjectLoader.stripAccents(raw).indexOf(qNorm) !== -1) {
    return `<mark class="search-hit">${MarkdownVisualDiff.escapeHtml(raw)}</mark>`;
  }
  return MarkdownVisualDiff.escapeHtml(raw);
}

const STATUS_LABELS = {
  modified: 'Modificado',
  added: 'Añadido',
  deleted: 'Eliminado',
  unchanged: 'Sin cambios',
  baseline: 'Base'
};

export default function ContentSearchModal({ open, files, baselineOnly, onClose, onJumpToMatch }) {
  const [query, setQuery] = useState('');
  const [changedOnly, setChangedOnly] = useState(false);
  const inputRef = useRef(null);

  useEffect(() => {
    if (open) {
      setTimeout(() => {
        if (inputRef.current) {
          inputRef.current.focus();
          inputRef.current.select();
        }
      }, 20);
    }
  }, [open]);

  const result = useMemo(() => {
    const q = query.trim();
    if (!open || q.length < 2) return null;
    return ProjectLoader.searchContent(files || [], q, { changedOnly: !baselineOnly && changedOnly });
  }, [open, files, query, changedOnly, baselineOnly]);

  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal-card modal-card-wide">
        <div className="modal-header">
          <h3>🔍 Buscar texto en todos los documentos</h3>
          <button type="button" className="btn btn-sm btn-icon" onClick={onClose}>✕</button>
        </div>

        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <input
            ref={inputRef}
            className="search-input"
            style={{ flex: 1, minWidth: 220 }}
            type="search"
            placeholder="Escribe un término (ej: RGPD, 72 horas, tarifa)..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {!baselineOnly && (
            <label className="toggle-label" style={{ color: 'var(--text)' }}>
              <input
                type="checkbox"
                checked={changedOnly}
                onChange={(e) => setChangedOnly(e.target.checked)}
              />
              Solo en líneas con cambios (+/-)
            </label>
          )}
        </div>

        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 8 }}>
          {!result
            ? 'Escribe al menos 2 caracteres para buscar en todos los documentos.'
            : `${result.totalMatches} coincidencias en ${result.totalFilesMatched} archivos (${result.totalChangedMatches} en líneas modificadas).`}
        </div>

        <div className="modal-scroll">
          {result && result.groups.length === 0 && (
            <div className="empty-state" style={{ padding: 28 }}>
              No se encontraron coincidencias para "{query.trim()}".
            </div>
          )}

          {result && result.groups.map((grp) => (
            <div key={grp.path} className="search-result-group">
              <div className="search-result-header">
                <span>
                  📄 {grp.path}{' '}
                  <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}>
                    ({STATUS_LABELS[grp.status] || grp.status})
                  </span>
                </span>
                <span>
                  {grp.totalMatches}
                  {grp.changedMatches ? ` · ${grp.changedMatches} con cambios` : ''}
                </span>
              </div>
              {grp.matches.slice(0, 40).map((m, idx) => {
                const lnLabel = m.newLine != null ? `L${m.newLine}` : `L${m.oldLine}`;
                const sign = m.type === 'insert' ? '+' : m.type === 'delete' ? '-' : ' ';
                return (
                  <div
                    key={idx}
                    className={`search-result-row${m.type === 'insert' ? ' sr-add' : m.type === 'delete' ? ' sr-del' : ''}`}
                    onClick={() => onJumpToMatch(grp.path, m)}
                  >
                    <span style={{ minWidth: 46, color: 'var(--text-subtle)' }}>{lnLabel} {sign}</span>
                    <span
                      style={{ flex: 1, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}
                      dangerouslySetInnerHTML={{ __html: highlightSearchTermHtml(m.text, query.trim()) }}
                    />
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
