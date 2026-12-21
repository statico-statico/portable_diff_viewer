import React, { useEffect, useRef, useState } from 'react';
import { DiffEngine } from '../core/diffEngine.js';
import { FeedbackManager } from '../core/feedbackManager.js';
import { SuggestionEditor } from './SuggestionBox.jsx';

export default function CommentComposer({ file, target, onSubmit, onCancel }) {
  const lineRawText = (() => {
    if (!file || !target.lineNumber) return '';
    const sideTxt = target.side === 'before' ? file.oldText : file.newText;
    const lines = DiffEngine.normalizeLineEndings(sideTxt).split('\n');
    if (target.lineNumber >= 1 && target.lineNumber <= lines.length) {
      return lines[target.lineNumber - 1];
    }
    return '';
  })();

  const origForSuggestion = target.selectedText || lineRawText || target.excerpt || '';
  const [text, setText] = useState('');
  const [category, setCategory] = useState('suggestion');
  const [sugEnabled, setSugEnabled] = useState(Boolean(target.initialSuggestMode));
  const [proposedText, setProposedText] = useState(origForSuggestion);
  const taRef = useRef(null);

  useEffect(() => {
    if (taRef.current && !target.initialSuggestMode) {
      taRef.current.focus();
    }
  }, [target.initialSuggestMode]);

  const sugUI = SuggestionEditor({
    enabled: sugEnabled,
    onToggle: () => setSugEnabled((v) => !v),
    originalText: origForSuggestion,
    proposedText,
    onProposedChange: setProposedText
  });

  function handleSave() {
    const sugPayload = sugEnabled && proposedText.trim()
      ? { originalText: origForSuggestion, proposedText: proposedText.trim() }
      : null;
    const trimmed = text.trim();
    if (!trimmed && !sugPayload) return;
    onSubmit({
      target,
      text: trimmed || 'Propuesta de cambio:',
      category,
      suggestion: sugPayload
    });
  }

  return (
    <div className="comment-composer">
      {target.quote && target.quote.exact && (
        <div className="comment-quote" style={{ marginTop: 0 }}>
          Sobre selección: "{target.quote.exact}"
        </div>
      )}

      <textarea
        ref={taRef}
        placeholder={
          target.initialSuggestMode
            ? 'Motivo breve de tu propuesta (opcional si completas el cambio propuesto)...'
            : 'Escribe tu comentario o sugerencia para el equipo...'
        }
        value={text}
        onChange={(e) => setText(e.target.value)}
      />

      {sugUI.panel}

      <div className="comment-composer-bar">
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          <select
            className="select-control"
            style={{ padding: '4px 8px', fontSize: 12 }}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            {Object.keys(FeedbackManager.CATEGORIES).map((key) => (
              <option key={key} value={key}>
                {FeedbackManager.CATEGORIES[key].label}
              </option>
            ))}
          </select>
          {sugUI.toggleBtn}
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button type="button" className="btn btn-sm" onClick={onCancel}>
            Cancelar
          </button>
          <button type="button" className="btn btn-sm btn-primary" onClick={handleSave}>
            Añadir comentario
          </button>
        </div>
      </div>
    </div>
  );
}
