import React, { useMemo } from 'react';
import { MarkdownVisualDiff } from '../core/markdownVisualDiff.js';

export function SuggestionEditor({ enabled, onToggle, originalText, proposedText, onProposedChange }) {
  const previewHtml = useMemo(() => {
    if (!proposedText.trim()) return '';
    return MarkdownVisualDiff.renderInlineWordDiff(originalText || '', proposedText).html;
  }, [originalText, proposedText]);

  const origPreview = originalText
    ? originalText.slice(0, 70) + (originalText.length > 70 ? '…' : '')
    : '(texto nuevo)';

  return {
    toggleBtn: (
      <button
        type="button"
        className={`btn btn-sm${enabled ? ' btn-primary' : ''}`}
        onClick={onToggle}
      >
        ✏️ Proponer cambio
      </button>
    ),
    panel: enabled ? (
      <div className="composer-suggestion-wrap">
        <div className="composer-suggestion-label">
          <span>
            ✏️ Cambio propuesto sobre: <code>{origPreview}</code>
          </span>
        </div>
        <textarea
          style={{ minHeight: 52 }}
          placeholder="Escribe aquí la redacción exacta propuesta..."
          value={proposedText}
          onChange={(e) => onProposedChange(e.target.value)}
        />
        <div className="composer-suggestion-preview">
          {proposedText.trim() ? (
            <span dangerouslySetInnerHTML={{ __html: previewHtml }} />
          ) : (
            <span style={{ color: 'var(--text-subtle)' }}>
              Escribe la nueva redacción para previsualizar el cambio.
            </span>
          )}
        </div>
      </div>
    ) : null
  };
}

export default function SuggestionBox({ suggestion, onNotify }) {
  const diffHtml = useMemo(
    () => MarkdownVisualDiff.renderInlineWordDiff(suggestion.originalText || '', suggestion.proposedText || '').html,
    [suggestion.originalText, suggestion.proposedText]
  );

  function copyProposed() {
    const txt = suggestion.proposedText || '';
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt)
        .then(() => onNotify('Propuesta de cambio copiada al portapapeles.'))
        .catch(() => onNotify('No se pudo copiar al portapapeles.'));
    } else {
      onNotify('Portapapeles no disponible en este navegador.');
    }
  }

  return (
    <div className="comment-suggestion-box">
      <div className="suggestion-header">
        <span>✏️ Cambio propuesto</span>
        <button
          type="button"
          className="btn btn-sm"
          style={{ padding: '1px 6px', fontSize: 11 }}
          onClick={copyProposed}
        >
          📋 Copiar propuesta
        </button>
      </div>
      <div
        className="suggestion-diff-body"
        dangerouslySetInnerHTML={{ __html: diffHtml }}
      />
    </div>
  );
}
