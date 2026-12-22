import { useCallback, useEffect, useRef, useState } from 'react';
import { IterationModel } from '../core/iterationModel.js';
import { ProjectLoader } from '../core/projectLoader.js';
import { FeedbackManager } from '../core/feedbackManager.js';
import { SnapshotExporter } from '../core/snapshotExporter.js';
import { downloadTextFile } from '../utils/uiHelpers.js';

function buildDraftKey(projectId, iterId) {
  return `comparador_draft::${projectId || 'p'}::${iterId || 'i'}`;
}

function formatFeedbackChangeSummary(res) {
  const parts = [];
  if (res.addedComments > 0) parts.push(`+${res.addedComments} nuevos`);
  if (res.updatedComments > 0) parts.push(`${res.updatedComments} editados`);
  if (res.updatedResolutions > 0) parts.push(`${res.updatedResolutions} resoluciones`);
  if (res.removedComments > 0) parts.push(`${res.removedComments} eliminados`);
  if (res.updatedReviews > 0) parts.push(`${res.updatedReviews} revisados`);
  return parts.join(', ');
}

function feedbackEntriesEqual(a, b) {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].filename !== b[i].filename || a[i].rawText !== b[i].rawText) return false;
  }
  return true;
}

export function useFeedbackPersistence({
  feedbackMgr,
  bumpFeedback,
  workspace,
  setWorkspace,
  activeProject,
  targetIteration,
  selectedBaseId,
  selectedTargetId,
  comparison,
  exportAllAuthors,
  ensureAuthorName,
  liveStateRef,
  importFilesInputRef,
  onOpenNewIteration,
  onCloseSnapshotModal,
  showToast,
  showAutoRefreshNotification
}) {
  const [pendingDraft, setPendingDraft] = useState(null);
  const [lastSaveError, setLastSaveError] = useState(null); // { filename, message, at }
  const retrySaveRef = useRef(null);

  const clearSaveError = useCallback(() => setLastSaveError(null), []);

  // beforeunload guard
  useEffect(() => {
    function handleBeforeUnload(e) {
      if (feedbackMgr.isDirty()) {
        e.preventDefault();
        e.returnValue = '';
      }
    }
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [feedbackMgr]);

  const confirmLeaveIfDirty = useCallback(() => {
    if (!feedbackMgr.isDirty()) return true;
    return window.confirm('Tienes cambios en tus comentarios que aún no has guardado en JSON. ¿Seguro que quieres continuar y descartarlos?');
  }, [feedbackMgr]);

  const loadIterationFeedback = useCallback((projectId, tgtIter, bsIter, inheritOpen, isSnapshot) => {
    const nextDraftKey = buildDraftKey(projectId, tgtIter && tgtIter.id);
    const savedDraft = (!isSnapshot && tgtIter) ? feedbackMgr.peekDraft(nextDraftKey) : null;

    feedbackMgr.clearAll({ keepDraft: true });
    feedbackMgr.setStorageKey(nextDraftKey);
    if (tgtIter && tgtIter.feedbackJsonEntries && tgtIter.feedbackJsonEntries.length > 0) {
      feedbackMgr.importFeedbackPayloads(
        tgtIter.feedbackJsonEntries.map((e) => ({ filename: e.filename, data: e.rawText }))
      );
    }
    if (inheritOpen && bsIter && bsIter.feedbackJsonEntries && bsIter.feedbackJsonEntries.length > 0) {
      feedbackMgr.importInheritedBasePayloads(
        bsIter.feedbackJsonEntries.map((e) => ({ filename: e.filename, data: e.rawText })),
        bsIter.id
      );
    }
    setPendingDraft(savedDraft ? { key: nextDraftKey, draft: savedDraft } : null);
    setLastSaveError(null);
    bumpFeedback();
  }, [feedbackMgr, bumpFeedback]);

  const refreshFeedbackFromDisk = useCallback(async (opts = {}) => {
    const { workspace: ws, activeProject: proj, targetIteration: tgt } = liveStateRef.current;
    if (opts.isAuto && (!ws.rootDirHandle || ws.isSnapshotMode || !proj || !tgt)) return;

    if (ws.rootDirHandle && proj && tgt) {
      try {
        const [jsonEntries, scan] = await Promise.all([
          ProjectLoader.readFeedbackFromIterationHandle(
            ws.rootDirHandle,
            proj.dirSegments,
            tgt.id
          ),
          ProjectLoader.scanProjectUpdatesFromHandle(ws.rootDirHandle, proj)
        ]);

        const feedbackChanged = !feedbackEntriesEqual(tgt.feedbackJsonEntries, jsonEntries);
        const hasProjectUpdates = feedbackChanged || scan.updatedMetas.length > 0 || scan.newIterations.length > 0;
        if (hasProjectUpdates) {
          setWorkspace((prev) => ({
            ...prev,
            projects: prev.projects.map((p) => {
              if (p.id !== proj.id) return p;
              const metaPatchMap = Object.create(null);
              scan.updatedMetas.forEach((u) => { metaPatchMap[u.id] = u.nextMeta; });
              let nextIters = p.iterations.map((it) => {
                let updated = it;
                if (feedbackChanged && it.id === tgt.id) updated = { ...updated, feedbackJsonEntries: jsonEntries };
                if (metaPatchMap[it.id]) updated = { ...updated, meta: metaPatchMap[it.id] };
                return updated;
              });
              if (scan.newIterations.length > 0) {
                const existingIds = new Set(nextIters.map((x) => x.id));
                const added = scan.newIterations.filter((x) => !existingIds.has(x.id));
                if (added.length > 0) {
                  nextIters = IterationModel.sortIterations(nextIters.concat(added));
                }
              }
              return { ...p, iterations: nextIters };
            })
          }));
        }

        const res = feedbackMgr.importFeedbackPayloads(
          jsonEntries.map((it) => ({ filename: it.filename, data: it.rawText }))
        );
        if (res.hasChanges) {
          bumpFeedback();
          showAutoRefreshNotification({
            variant: 'update',
            title: opts.isAuto ? '🔔 Novedades incorporadas (feedback/)' : '🔔 Feedback actualizado',
            message: formatFeedbackChangeSummary(res) +
              (opts.isAuto && (liveStateRef.current.openComposer || liveStateRef.current.editingCommentId || liveStateRef.current.replyingToId)
                ? ' · Editor abierto conservado.'
                : '.'),
            showCommentsAction: true,
            durationMs: opts.isAuto ? 9000 : 7500
          });
        }

        if (scan.updatedMetas.length > 0) {
          scan.updatedMetas.forEach((u) => {
            const stInfo = IterationModel.getIterationStatusInfo(u.nextMeta.status);
            showAutoRefreshNotification({
              variant: 'info',
              title: `🔄 Estado actualizado (${u.id})`,
              message: `Ahora está en "${stInfo.icon} ${stInfo.label}"${u.nextMeta.updatedBy ? ` (por ${u.nextMeta.updatedBy})` : ''}.`,
              durationMs: 7500
            });
          });
        }

        if (scan.newIterations.length > 0) {
          const newest = scan.newIterations[scan.newIterations.length - 1];
          showAutoRefreshNotification({
            variant: 'update',
            title: '✨ Nueva iteración detectada',
            message: `Se encontró ${newest.id} (${newest.meta.title}) en disco.`,
            actionLabel: `Abrir ${newest.id}`,
            onAction: () => {
              if (onOpenNewIteration) onOpenNewIteration(proj.id, tgt, newest);
            },
            durationMs: 14000
          });
        }

        if (!res.hasChanges && scan.updatedMetas.length === 0 && scan.newIterations.length === 0 && !opts.isAuto && !opts.silentIfNoChanges) {
          showToast(`✓ Sin novedades en ${tgt.id}/ (${res.importedFiles} JSON revisados).`);
        }
      } catch (e) {
        if (!opts.isAuto) {
          showToast(`No se pudo refrescar feedback/: ${e.message}`);
        }
      }
      return;
    }

    if (ws.isSnapshotMode) {
      showToast('Este es un informe HTML estático; usa "📥 Importar JSON (N)" si quieres cargar comentarios adicionales.');
      return;
    }

    if (importFilesInputRef.current) {
      importFilesInputRef.current.value = '';
      importFilesInputRef.current.click();
    }
  }, [liveStateRef, setWorkspace, feedbackMgr, bumpFeedback, importFilesInputRef, onOpenNewIteration, showAutoRefreshNotification, showToast]);

  const handleSaveFeedback = useCallback(() => {
    if (!activeProject || !targetIteration) return;
    ensureAuthorName(async (authorName) => {
      const onlyMine = !exportAllAuthors && feedbackMgr.getAuthors().some(
        (a) => ProjectLoader.stripAccents(a) !== ProjectLoader.stripAccents(authorName)
      );
      const payload = feedbackMgr.exportFeedbackJson({
        onlyCurrentAuthor: onlyMine,
        reportMeta: {
          title: `${activeProject.name} — ${targetIteration.meta.title}`,
          projectName: activeProject.name,
          iterationId: targetIteration.id
        },
        totalFiles: comparison ? comparison.stats.totalFiles : 0
      });
      const filename = FeedbackManager.buildFeedbackFilename(authorName);
      const jsonText = JSON.stringify(payload, null, 2) + '\n';

      if (workspace.rootDirHandle) {
        try {
          await ProjectLoader.writeFeedbackToIterationHandle(
            workspace.rootDirHandle,
            activeProject.dirSegments,
            targetIteration.id,
            filename,
            jsonText
          );
          setLastSaveError(null);
          feedbackMgr.markSaved();
          bumpFeedback();
          showToast(`💾 Guardado en ${targetIteration.id}/feedback/${filename}`);
          await refreshFeedbackFromDisk({ silentIfNoChanges: true });
          return;
        } catch (err) {
          const writeErrorMsg = (err && err.message)
            ? err.message
            : 'Permiso denegado o carpeta no disponible.';
          setLastSaveError({ filename, message: writeErrorMsg, at: new Date().toISOString() });
          downloadTextFile(filename, jsonText, 'application/json;charset=utf-8');
          showAutoRefreshNotification({
            variant: 'warning',
            title: '⚠️ No se pudo escribir en feedback/',
            message: `Motivo: ${writeErrorMsg} Se descargó una copia local (${filename}). Puedes reintentar o copiarlo manualmente en ${targetIteration.id}/feedback/.`,
            durationMs: 12000,
            actionLabel: '↻ Reintentar guardado en carpeta',
            onAction: () => {
              if (retrySaveRef.current) retrySaveRef.current();
            }
          });
          return;
        }
      }

      setLastSaveError(null);
      downloadTextFile(filename, jsonText, 'application/json;charset=utf-8');
      feedbackMgr.markSaved();
      bumpFeedback();
      showToast(`Feedback descargado como ${filename} (copiar en ${targetIteration.id}/feedback/).`);
    });
  }, [activeProject, targetIteration, exportAllAuthors, feedbackMgr, comparison, workspace.rootDirHandle, ensureAuthorName, bumpFeedback, refreshFeedbackFromDisk, showAutoRefreshNotification, showToast]);

  retrySaveRef.current = handleSaveFeedback;

  const commitIterationMeta = useCallback((iterId, nextMetaRaw) => {
    if (!activeProject) return;
    ensureAuthorName(async (authorName) => {
      const serialized = IterationModel.serializeIterationMeta(nextMetaRaw, authorName);
      const jsonText = JSON.stringify(serialized, null, 2) + '\n';

      setWorkspace((prev) => ({
        ...prev,
        projects: prev.projects.map((p) => {
          if (p.id !== activeProject.id) return p;
          return {
            ...p,
            iterations: p.iterations.map((it) =>
              it.id === iterId ? { ...it, meta: serialized } : it
            )
          };
        })
      }));

      if (workspace.rootDirHandle) {
        try {
          await ProjectLoader.writeIterationMetaToHandle(
            workspace.rootDirHandle,
            activeProject.dirSegments,
            iterId,
            jsonText
          );
          const stInfo = IterationModel.getIterationStatusInfo(serialized.status);
          showToast(`Estado actualizado en ${iterId}/iteration.json: ${stInfo.icon} ${stInfo.label}`);
          return;
        } catch {}
      }

      downloadTextFile('iteration.json', jsonText, 'application/json;charset=utf-8');
      showToast(`Actualizado en memoria. Descargado iteration.json (copiar en ${iterId}/).`);
    });
  }, [activeProject, setWorkspace, workspace.rootDirHandle, ensureAuthorName, showToast]);

  const handleImportJsonInput = useCallback(async (e) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const payloads = [];
    for (let i = 0; i < files.length; i++) {
      payloads.push({ filename: files[i].name, data: await files[i].text() });
    }
    const res = feedbackMgr.importFeedbackPayloads(payloads);
    bumpFeedback();
    showToast(`Importados ${res.importedFiles} ficheros (${res.addedComments} nuevos, ${res.skippedInvalid} omitidos).`);
  }, [feedbackMgr, bumpFeedback, showToast]);

  const handleConfirmSnapshot = useCallback(async ({ title, note, includeComments, includeAllIterations }) => {
    if (!activeProject || !targetIteration) return;
    const shell = (typeof window !== 'undefined' && window.__INITIAL_SHELL_HTML__) || '';
    if (!shell) {
      showToast('Plantilla HTML no disponible para exportar.');
      return;
    }

    const hydratedProject = await ProjectLoader.hydrateProjectAssetsForSnapshot(activeProject, {
      includeAllIterations,
      selectedBaseId,
      selectedTargetId
    });

    const currentTargetFeedback = includeComments
      ? feedbackMgr.exportFeedbackJson({
          onlyCurrentAuthor: false,
          reportMeta: { title },
          totalFiles: comparison ? comparison.stats.totalFiles : 0
        })
      : null;

    const payload = SnapshotExporter.buildProjectSnapshotPayload({
      project: hydratedProject,
      selectedBaseId,
      selectedTargetId,
      includeAllIterations,
      includeComments,
      currentTargetFeedbackJson: currentTargetFeedback,
      reportMeta: { title, note }
    });

    const html = SnapshotExporter.buildSnapshotHtml(shell, payload);
    const dateStr = new Date().toISOString().slice(0, 10);
    downloadTextFile(`informe_${activeProject.id}_${dateStr}.html`, html, 'text/html;charset=utf-8');
    if (includeComments && feedbackMgr.isDirty()) {
      feedbackMgr.markSaved();
      bumpFeedback();
    }
    if (onCloseSnapshotModal) onCloseSnapshotModal();
    showToast('Informe HTML autocontenido (v2.0) descargado.');
  }, [activeProject, targetIteration, selectedBaseId, selectedTargetId, feedbackMgr, comparison, bumpFeedback, onCloseSnapshotModal, showToast]);

  return {
    pendingDraft,
    setPendingDraft,
    lastSaveError,
    clearSaveError,
    confirmLeaveIfDirty,
    loadIterationFeedback,
    refreshFeedbackFromDisk,
    handleSaveFeedback,
    commitIterationMeta,
    handleImportJsonInput,
    handleConfirmSnapshot
  };
}
