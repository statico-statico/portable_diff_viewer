import { useEffect } from 'react';

export const SHORTCUTS_LIST = [
  {
    group: 'Navegación',
    items: [
      { keys: 'Alt + ↑ / ↓', label: 'Ir al cambio anterior o siguiente del archivo' },
      { keys: 'Alt + Shift + ↑ / ↓', label: 'Ir al comentario abierto anterior o siguiente' }
    ]
  },
  {
    group: 'Guardado y búsqueda',
    items: [
      { keys: 'Ctrl / ⌘ + S', label: 'Guardar feedback de la iteración actual' },
      { keys: 'Ctrl / ⌘ + Shift + F', label: 'Buscar texto en todos los documentos' }
    ]
  },
  {
    group: 'Interfaz',
    items: [
      { keys: '?', label: 'Mostrar u ocultar esta guía de atajos' },
      { keys: 'Esc', label: 'Cerrar modales, selector o popover activo' }
    ]
  }
];

function isEditableTarget(el) {
  if (!el || el.nodeType !== 1) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(el.isContentEditable);
}

export function useKeyboardShortcuts({
  canSave,
  canSearch,
  onSave,
  onOpenSearch,
  onNavigateChange,
  onNavigateOpenComment,
  onToggleHelp,
  onEscape
}) {
  useEffect(() => {
    function handleKeyDown(e) {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') {
        if (canSave) {
          e.preventDefault();
          onSave();
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        if (canSearch) {
          e.preventDefault();
          onOpenSearch();
        }
        return;
      }
      if (e.altKey && e.shiftKey && e.key === 'ArrowUp') {
        e.preventDefault();
        onNavigateOpenComment(-1);
        return;
      }
      if (e.altKey && e.shiftKey && e.key === 'ArrowDown') {
        e.preventDefault();
        onNavigateOpenComment(1);
        return;
      }
      if (e.altKey && !e.shiftKey && e.key === 'ArrowUp') {
        e.preventDefault();
        onNavigateChange(-1);
        return;
      }
      if (e.altKey && !e.shiftKey && e.key === 'ArrowDown') {
        e.preventDefault();
        onNavigateChange(1);
        return;
      }
      if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (isEditableTarget(document.activeElement)) return;
        e.preventDefault();
        onToggleHelp();
        return;
      }
      if (e.key === 'Escape') {
        onEscape();
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [canSave, canSearch, onSave, onOpenSearch, onNavigateChange, onNavigateOpenComment, onToggleHelp, onEscape]);
}
