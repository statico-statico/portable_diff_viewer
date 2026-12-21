import React from 'react';
import { IterationModel } from '../core/iterationModel.js';

export default function IterationBar({
  project,
  baseId,
  targetId,
  baselineOnly,
  onSelectTarget,
  onSelectBase,
  onQuickStatusChange,
  onOpenIterationModal,
  onOpenProjectSummary,
  canInheritBaseThreads,
  includeBaseOpenThreads,
  baseOpenThreadsCount,
  onToggleInheritBaseThreads,
  comparisonStats,
  isSnapshotMode
}) {
  const iterations = project.iterations || [];
  const targetIter = iterations.find((it) => it.id === targetId) || null;
  const targetStatus = targetIter
    ? IterationModel.getIterationStatusInfo(targetIter.meta.status)
    : IterationModel.ITERATION_STATUSES.in_review;

  const baseOptions = iterations.filter((it) => it.id !== targetId);

  return (
    <div className="iteration-bar" role="region" aria-label="Selector de iteraciones">
      <div className="iteration-bar-group">
        <div className="iteration-select-wrap">
          <label htmlFor="sel-base-iter">Base:</label>
          <select
            id="sel-base-iter"
            className="iteration-select"
            value={baseId || '__none__'}
            onChange={(e) => onSelectBase(e.target.value === '__none__' ? null : e.target.value)}
          >
            <option value="__none__">Sin base (lectura inicial)</option>
            {baseOptions.map((it) => (
              <option key={it.id} value={it.id}>
                {it.id} — {it.meta.title}
              </option>
            ))}
          </select>
        </div>

        <span className="iteration-arrow" aria-hidden="true">→</span>

        <div className="iteration-select-wrap">
          <label htmlFor="sel-target-iter">Iteración:</label>
          <select
            id="sel-target-iter"
            className="iteration-select"
            value={targetId || ''}
            onChange={(e) => onSelectTarget(e.target.value)}
          >
            {iterations.map((it, idx) => {
              const st = IterationModel.getIterationStatusInfo(it.meta.status);
              const isLatest = idx === iterations.length - 1;
              return (
                <option key={it.id} value={it.id}>
                  {it.id} — {it.meta.title} [{st.label}]{isLatest ? ' ★' : ''}
                </option>
              );
            })}
          </select>
        </div>

        {targetIter && (
          <select
            aria-label="Estado de la iteración"
            className={`iter-status-select tone-${targetStatus.tone}`}
            value={targetIter.meta.status}
            disabled={isSnapshotMode}
            title={isSnapshotMode ? 'Modo solo lectura (snapshot)' : 'Cambiar estado de la iteración (iteration.json)'}
            onChange={(e) => onQuickStatusChange(e.target.value)}
          >
            {IterationModel.ITERATION_STATUS_ORDER.map((statusKey) => {
              const info = IterationModel.ITERATION_STATUSES[statusKey];
              return (
                <option key={statusKey} value={statusKey}>
                  {info.icon} {info.label}
                </option>
              );
            })}
          </select>
        )}

        <button
          type="button"
          className="btn btn-sm"
          onClick={onOpenIterationModal}
          title="Ver historial de iteraciones y editar detalles"
        >
          ℹ Iteración
        </button>

        {onOpenProjectSummary && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={onOpenProjectSummary}
            title="Ver resumen ejecutivo del proyecto entre iteraciones"
          >
            📈 Proyecto
          </button>
        )}

        {canInheritBaseThreads && (
          <button
            type="button"
            className={`inherit-chip${includeBaseOpenThreads ? ' active' : ''}`}
            onClick={onToggleInheritBaseThreads}
            title="Mostrar y reubicar automáticamente los hilos abiertos de la iteración base"
          >
            🔗 Hilos base ({baseOpenThreadsCount})
          </button>
        )}
      </div>

      <div className="iteration-bar-group">
        {comparisonStats && (
          baselineOnly ? (
            <span className="pill pill-base">
              Versión base · {comparisonStats.totalFiles} archivo(s)
            </span>
          ) : (
            <span className={`pill ${comparisonStats.changedFiles > 0 ? 'pill-mod' : 'pill-eq'}`}>
              {comparisonStats.changedFiles} con cambios · +{comparisonStats.totalAdditions} -{comparisonStats.totalDeletions}
            </span>
          )
        )}
      </div>
    </div>
  );
}
