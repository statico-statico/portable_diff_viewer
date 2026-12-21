import { useCallback, useEffect, useMemo, useState } from 'react';
import { IterationModel } from '../core/iterationModel.js';
import { ProjectLoader } from '../core/projectLoader.js';
import { FeedbackManager } from '../core/feedbackManager.js';

function countOpenThreadsInEntries(entries) {
  if (!entries || entries.length === 0) return 0;
  const tmp = FeedbackManager.createManager({ initialAuthor: '' });
  tmp.importFeedbackPayloads(entries.map((it) => ({ filename: it.filename, data: it.rawText })));
  return tmp.getComments({ onlyRoot: true, resolution: 'open' }).length;
}

export function useWorkspaceLoader({
  feedbackMgr,
  bumpFeedback,
  persistenceRef,
  autoRefreshCtrlRef,
  showToast,
  showAutoRefreshNotification,
  onResetViewState
}) {
  const [screen, setScreen] = useState('landing'); // 'landing' | 'projects' | 'workspace'
  const [workspace, setWorkspace] = useState({
    mode: 'single-project',
    workspaceName: '',
    projects: [],
    rootDirHandle: null,
    isSnapshotMode: false,
    reportMeta: null,
    snapshotGeneratedAt: ''
  });

  const [activeProjectId, setActiveProjectId] = useState(null);
  const [selectedBaseId, setSelectedBaseId] = useState(null);
  const [selectedTargetId, setSelectedTargetId] = useState(null);
  const [includeBaseOpenThreads, setIncludeBaseOpenThreads] = useState(true);

  const activeProject = useMemo(
    () => workspace.projects.find((p) => p.id === activeProjectId) || null,
    [workspace.projects, activeProjectId]
  );

  const targetIteration = useMemo(
    () => (activeProject ? activeProject.iterations.find((it) => it.id === selectedTargetId) || null : null),
    [activeProject, selectedTargetId]
  );

  const baseIteration = useMemo(
    () => (activeProject && selectedBaseId ? activeProject.iterations.find((it) => it.id === selectedBaseId) || null : null),
    [activeProject, selectedBaseId]
  );

  const baselineOnly = Boolean(targetIteration && !baseIteration);

  const baseOpenThreadsCount = useMemo(
    () => (baseIteration ? countOpenThreadsInEntries(baseIteration.feedbackJsonEntries) : 0),
    [baseIteration]
  );

  const callConfirmLeave = useCallback(() => {
    const fn = persistenceRef.current && persistenceRef.current.confirmLeaveIfDirty;
    return typeof fn === 'function' ? fn() : true;
  }, [persistenceRef]);

  const callLoadFeedback = useCallback((projectId, tgt, bs, inheritOpen, isSnapshot) => {
    const fn = persistenceRef.current && persistenceRef.current.loadIterationFeedback;
    if (typeof fn === 'function') fn(projectId, tgt, bs, inheritOpen, isSnapshot);
  }, [persistenceRef]);

  const openProject = useCallback((projectObj, explicitTargetId = null, forceSkipDirty = false) => {
    if (!projectObj) return;
    if (!forceSkipDirty && !callConfirmLeave()) return;

    const iterations = projectObj.iterations || [];
    let pair;
    if (explicitTargetId && iterations.some((it) => it.id === explicitTargetId)) {
      pair = {
        baseId: IterationModel.getDefaultBaseForTarget(iterations, explicitTargetId),
        targetId: explicitTargetId
      };
    } else {
      pair = IterationModel.getDefaultComparisonPair(iterations);
    }

    const tgt = iterations.find((it) => it.id === pair.targetId) || null;
    const bs = pair.baseId ? iterations.find((it) => it.id === pair.baseId) || null : null;

    setActiveProjectId(projectObj.id);
    setSelectedBaseId(pair.baseId);
    setSelectedTargetId(pair.targetId);
    if (onResetViewState) {
      onResetViewState({ filterStatus: pair.baseId ? 'changed' : 'all', clearThreads: true, clearEditors: true });
    }
    setIncludeBaseOpenThreads(true);
    setScreen('workspace');

    callLoadFeedback(projectObj.id, tgt, bs, true, false);
  }, [callConfirmLeave, callLoadFeedback, onResetViewState]);

  const handleWorkspaceLoaded = useCallback((entries, dirHandle) => {
    const res = ProjectLoader.classifyWorkspaceEntries(entries);
    if (!res.ok) {
      showToast(res.error || 'No se encontraron iteraciones válidas.');
      return;
    }

    setWorkspace({
      mode: res.mode,
      workspaceName: res.workspaceName,
      projects: res.projects,
      rootDirHandle: dirHandle || null,
      isSnapshotMode: false,
      reportMeta: { title: res.workspaceName },
      snapshotGeneratedAt: ''
    });

    if (res.mode === 'multi-project' && res.projects.length > 1) {
      setActiveProjectId(null);
      setSelectedBaseId(null);
      setSelectedTargetId(null);
      feedbackMgr.clearAll();
      bumpFeedback();
      setScreen('projects');
      showToast(`Detectados ${res.projects.length} proyectos en "${res.workspaceName}".`);
    } else {
      const onlyProject = res.projects[0];
      openProject(onlyProject, null, true);
      if (dirHandle) {
        const arSec = autoRefreshCtrlRef.current ? autoRefreshCtrlRef.current.getState().intervalSec : 30;
        showAutoRefreshNotification({
          variant: 'info',
          title: '🔄 Auto-refresco activo',
          message: `Comprobando novedades en feedback/ cada ${arSec} s.`,
          durationMs: 4500
        });
      }
    }
  }, [feedbackMgr, bumpFeedback, openProject, autoRefreshCtrlRef, showToast, showAutoRefreshNotification]);

  const handleVirtualWorkspaceLoaded = useCallback((wsResult) => {
    if (!wsResult || !wsResult.ok) return;
    setWorkspace({
      mode: wsResult.mode,
      workspaceName: wsResult.workspaceName,
      projects: wsResult.projects,
      rootDirHandle: null,
      isSnapshotMode: false,
      reportMeta: { title: wsResult.workspaceName },
      snapshotGeneratedAt: ''
    });
    openProject(wsResult.projects[0], null, true);
  }, [openProject]);

  // Boot from embedded Schema v2.0 Snapshot HTML if present
  useEffect(() => {
    const el = document.getElementById('embedded-diff-data');
    if (!el || !el.textContent || el.textContent.trim() === 'null') return;
    try {
      const snap = JSON.parse(el.textContent);
      if (!snap || snap.schemaVersion !== '2.0' || !snap.project || !Array.isArray(snap.project.iterations)) {
        return;
      }
      const proj = { ...snap.project, dirSegments: [] };
      setWorkspace({
        mode: 'single-project',
        workspaceName: proj.name,
        projects: [proj],
        rootDirHandle: null,
        isSnapshotMode: true,
        reportMeta: snap.reportMeta || { title: proj.name, note: '' },
        snapshotGeneratedAt: snap.generatedAt || ''
      });
      setActiveProjectId(proj.id);
      const pair = snap.selectedTargetId
        ? { baseId: snap.selectedBaseId || null, targetId: snap.selectedTargetId }
        : IterationModel.getDefaultComparisonPair(proj.iterations);
      setSelectedBaseId(pair.baseId);
      setSelectedTargetId(pair.targetId);
      if (onResetViewState) {
        onResetViewState({ filterStatus: pair.baseId ? 'changed' : 'all', clearThreads: false, clearEditors: false });
      }
      setIncludeBaseOpenThreads(true);
      setScreen('workspace');

      const tgt = proj.iterations.find((it) => it.id === pair.targetId) || null;
      const bs = pair.baseId ? proj.iterations.find((it) => it.id === pair.baseId) || null : null;
      callLoadFeedback(proj.id, tgt, bs, true, true);
    } catch {
      showToast('Error al leer los datos incrustados del informe.');
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSelectTargetIteration = useCallback((nextTargetId) => {
    if (!activeProject || nextTargetId === selectedTargetId) return;
    if (!callConfirmLeave()) return;

    const nextBaseId = IterationModel.getDefaultBaseForTarget(activeProject.iterations, nextTargetId);
    const tgt = activeProject.iterations.find((it) => it.id === nextTargetId) || null;
    const bs = nextBaseId ? activeProject.iterations.find((it) => it.id === nextBaseId) || null : null;

    setSelectedTargetId(nextTargetId);
    setSelectedBaseId(nextBaseId);
    if (onResetViewState) {
      onResetViewState({ filterStatus: nextBaseId ? 'changed' : 'all', clearThreads: true, clearEditors: true });
    }
    callLoadFeedback(activeProject.id, tgt, bs, includeBaseOpenThreads, workspace.isSnapshotMode);
  }, [activeProject, selectedTargetId, callConfirmLeave, includeBaseOpenThreads, workspace.isSnapshotMode, callLoadFeedback, onResetViewState]);

  const handleSelectBaseIteration = useCallback((nextBaseId) => {
    if (!activeProject || nextBaseId === selectedBaseId) return;
    const bs = nextBaseId ? activeProject.iterations.find((it) => it.id === nextBaseId) || null : null;
    setSelectedBaseId(nextBaseId);
    if (onResetViewState) {
      onResetViewState({ filterStatus: nextBaseId ? 'changed' : 'all', clearThreads: false, clearEditors: false });
    }

    if (!feedbackMgr.isDirty()) {
      callLoadFeedback(activeProject.id, targetIteration, bs, includeBaseOpenThreads, workspace.isSnapshotMode);
    }
  }, [activeProject, selectedBaseId, feedbackMgr, targetIteration, includeBaseOpenThreads, workspace.isSnapshotMode, callLoadFeedback, onResetViewState]);

  const handleToggleInheritBaseThreads = useCallback(() => {
    if (!callConfirmLeave()) return;
    const next = !includeBaseOpenThreads;
    setIncludeBaseOpenThreads(next);
    callLoadFeedback(activeProject ? activeProject.id : '', targetIteration, baseIteration, next, workspace.isSnapshotMode);
  }, [callConfirmLeave, includeBaseOpenThreads, activeProject, targetIteration, baseIteration, workspace.isSnapshotMode, callLoadFeedback]);

  const handleChangeFolder = useCallback(() => {
    if (!callConfirmLeave()) return;
    if (feedbackMgr.isDirty()) feedbackMgr.markSaved();
    if (persistenceRef.current && persistenceRef.current.clearSaveError) {
      persistenceRef.current.clearSaveError();
    }
    setWorkspace((prev) => ({ ...prev, rootDirHandle: null, isSnapshotMode: false }));
    setScreen('landing');
    bumpFeedback();
  }, [callConfirmLeave, feedbackMgr, persistenceRef, bumpFeedback]);

  const handleBackToProjects = useCallback(() => {
    if (!callConfirmLeave()) return;
    setScreen('projects');
  }, [callConfirmLeave]);

  return {
    screen,
    setScreen,
    workspace,
    setWorkspace,
    activeProjectId,
    selectedBaseId,
    setSelectedBaseId,
    selectedTargetId,
    setSelectedTargetId,
    includeBaseOpenThreads,
    activeProject,
    targetIteration,
    baseIteration,
    baselineOnly,
    baseOpenThreadsCount,
    openProject,
    handleWorkspaceLoaded,
    handleVirtualWorkspaceLoaded,
    handleSelectTargetIteration,
    handleSelectBaseIteration,
    handleToggleInheritBaseThreads,
    handleChangeFolder,
    handleBackToProjects
  };
}
