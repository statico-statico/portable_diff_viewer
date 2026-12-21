import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { DiffEngine } from './core/diffEngine.js';
import { MarkdownVisualDiff } from './core/markdownVisualDiff.js';
import { IterationModel } from './core/iterationModel.js';
import { ProjectLoader } from './core/projectLoader.js';
import { FeedbackManager } from './core/feedbackManager.js';
import { CommentRelocator } from './core/commentRelocator.js';
import { SnapshotExporter } from './core/snapshotExporter.js';
import { AutoRefreshController } from './core/autoRefreshController.js';
import {
  commentsForLine,
  commentsForUnifiedOp,
  downloadTextFile,
  isSameTarget,
  mapCommentsToBlocks,
  threadKeyForTarget
} from './utils/uiHelpers.js';

import LandingView from './components/LandingView.jsx';
import ProjectPickerView from './components/ProjectPickerView.jsx';
import WorkspaceHeader from './components/WorkspaceHeader.jsx';
import IterationBar from './components/IterationBar.jsx';
import Sidebar from './components/Sidebar.jsx';
import FileHeader from './components/FileHeader.jsx';
import VisualMarkdownView from './components/VisualMarkdownView.jsx';
import SplitDiffView from './components/SplitDiffView.jsx';
import UnifiedDiffView from './components/UnifiedDiffView.jsx';
import CommentThread from './components/CommentThread.jsx';
import CommentsDrawer from './components/CommentsDrawer.jsx';
import IterationModal from './components/IterationModal.jsx';
import ApprovalGateModal from './components/ApprovalGateModal.jsx';
import ProjectSummaryModal from './components/ProjectSummaryModal.jsx';
import ProjectMetaModal from './components/ProjectMetaModal.jsx';
import SnapshotModal from './components/SnapshotModal.jsx';
import AuthorModal from './components/AuthorModal.jsx';
import ContentSearchModal from './components/ContentSearchModal.jsx';
import StatusSummaryModal from './components/StatusSummaryModal.jsx';
import AiExportModal from './components/AiExportModal.jsx';
import ImageLightboxModal from './components/ImageLightboxModal.jsx';
import ToastStack from './components/ToastStack.jsx';
import AutoRefreshNotifications from './components/AutoRefreshNotifications.jsx';

function getSafeStorage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

const UI_PREFS_STORAGE_KEY = 'comparador_ui_prefs_v2';

function loadUiPrefs(storage) {
  const defaults = {
    viewMode: 'visual',
    fullContext: true,
    ignoreWhitespace: false,
    includeNonMd: false,
    sidebarOpen: true
  };
  if (!storage || typeof storage.getItem !== 'function') return defaults;
  try {
    const raw = storage.getItem(UI_PREFS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return {
      viewMode: ['visual', 'split', 'unified'].includes(parsed.viewMode) ? parsed.viewMode : defaults.viewMode,
      fullContext: typeof parsed.fullContext === 'boolean' ? parsed.fullContext : defaults.fullContext,
      ignoreWhitespace: typeof parsed.ignoreWhitespace === 'boolean' ? parsed.ignoreWhitespace : defaults.ignoreWhitespace,
      includeNonMd: typeof parsed.includeNonMd === 'boolean' ? parsed.includeNonMd : defaults.includeNonMd,
      sidebarOpen: typeof parsed.sidebarOpen === 'boolean' ? parsed.sidebarOpen : defaults.sidebarOpen
    };
  } catch {
    return defaults;
  }
}

function buildDraftKey(projectId, iterId) {
  return `comparador_draft::${projectId || 'p'}::${iterId || 'i'}`;
}

function findAncestorWithClass(node, clsName, stopAt) {
  let cur = node && node.nodeType === 3 ? node.parentNode : node;
  while (cur && cur !== stopAt) {
    if (cur.nodeType === 1 && cur.classList && cur.classList.contains(clsName)) return cur;
    cur = cur.parentNode;
  }
  return null;
}

function isInsideTag(node, tagName, stopAt) {
  let cur = node && node.nodeType === 3 ? node.parentNode : node;
  while (cur && cur !== stopAt) {
    if (cur.nodeType === 1 && cur.tagName === tagName) return true;
    cur = cur.parentNode;
  }
  return false;
}

function collectSelectableTextNodes(rootEl, skipDel) {
  const list = [];
  function walk(node, insideDel, insideMark) {
    if (!node) return;
    if (node.nodeType === 3) {
      if (!insideDel && !insideMark && node.nodeValue) list.push(node);
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = node.tagName;
    const nextDel = insideDel || tag === 'DEL';
    const nextMark = insideMark || (tag === 'MARK' && node.classList && node.classList.contains('comment-quote-mark'));
    if (skipDel && nextDel) return;
    for (let ch = node.firstChild; ch; ch = ch.nextSibling) {
      walk(ch, nextDel, nextMark);
    }
  }
  walk(rootEl, false, false);
  return list;
}

function resolveSelectionLineNumber(fileObj, side, startLine, endLine, selectedText) {
  if (!fileObj || !startLine) return startLine || 1;
  const raw = side === 'before' ? fileObj.oldText : fileObj.newText;
  const lines = DiffEngine.normalizeLineEndings(raw).split('\n');
  const qLow = selectedText.toLowerCase();
  const fromIdx = Math.max(0, startLine - 1);
  const toIdx = Math.min(lines.length - 1, (endLine || startLine) - 1);
  for (let i = fromIdx; i <= toIdx; i++) {
    const stripped = lines[i].replace(/[`*_~]/g, '').toLowerCase();
    if (lines[i].toLowerCase().indexOf(qLow) !== -1 || stripped.indexOf(qLow) !== -1) {
      return i + 1;
    }
  }
  return startLine;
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

function countOpenThreadsInEntries(entries) {
  if (!entries || entries.length === 0) return 0;
  const tmp = FeedbackManager.createManager({ initialAuthor: '' });
  tmp.importFeedbackPayloads(entries.map((it) => ({ filename: it.filename, data: it.rawText })));
  return tmp.getComments({ onlyRoot: true, resolution: 'open' }).length;
}

export default function App() {
  const safeStorage = useMemo(() => getSafeStorage(), []);

  const feedbackMgrRef = useRef(null);
  if (!feedbackMgrRef.current) {
    const authorInit = FeedbackManager.resolveInitialAuthor(
      typeof window !== 'undefined' ? window.location : {},
      safeStorage
    );
    feedbackMgrRef.current = FeedbackManager.createManager({
      initialAuthor: authorInit.author,
      storage: safeStorage
    });
  }
  const feedbackMgr = feedbackMgrRef.current;

  const [feedbackVersion, setFeedbackVersion] = useState(0);
  const bumpFeedback = useCallback(() => setFeedbackVersion((v) => v + 1), []);

  const [author, setAuthorState] = useState(() => feedbackMgr.getAuthor());
  const setAuthor = useCallback((name) => {
    feedbackMgr.setAuthor(name);
    setAuthorState(feedbackMgr.getAuthor());
  }, [feedbackMgr]);

  // Theme
  const [theme, setTheme] = useState(() => {
    const saved = safeStorage ? safeStorage.getItem('comparador_theme') : null;
    return saved === 'dark' ? 'dark' : 'light';
  });
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    if (safeStorage) {
      try { safeStorage.setItem('comparador_theme', theme); } catch {}
    }
  }, [theme, safeStorage]);
  const toggleTheme = useCallback(() => setTheme((t) => (t === 'dark' ? 'light' : 'dark')), []);

  // Screen & Workspace State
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

  // View & Filters (persisted preferences)
  const initialPrefs = useMemo(() => loadUiPrefs(safeStorage), [safeStorage]);
  const [sidebarOpen, setSidebarOpen] = useState(initialPrefs.sidebarOpen);
  const [viewMode, setViewMode] = useState(initialPrefs.viewMode); // 'visual' | 'split' | 'unified'
  const [visualSubmode, setVisualSubmode] = useState('diff'); // 'diff' | 'clean'
  const [fullContext, setFullContext] = useState(initialPrefs.fullContext);
  const [ignoreWhitespace, setIgnoreWhitespace] = useState(initialPrefs.ignoreWhitespace);
  const [includeNonMd, setIncludeNonMd] = useState(initialPrefs.includeNonMd);
  const [filterStatus, setFilterStatus] = useState('changed');
  const [searchQuery, setSearchQuery] = useState('');
  const [activePath, setActivePath] = useState(null);

  useEffect(() => {
    if (!safeStorage || typeof safeStorage.setItem !== 'function') return;
    try {
      safeStorage.setItem(UI_PREFS_STORAGE_KEY, JSON.stringify({
        viewMode,
        fullContext,
        ignoreWhitespace,
        includeNonMd,
        sidebarOpen
      }));
    } catch {}
  }, [safeStorage, viewMode, fullContext, ignoreWhitespace, includeNonMd, sidebarOpen]);

  // Recoverable local draft for active (project, iteration)
  const [pendingDraft, setPendingDraft] = useState(null);

  const [expandedHunks, setExpandedHunks] = useState(() => new Set());
  const [expandedThreads, setExpandedThreads] = useState(() => new Set());
  const [openComposer, setOpenComposer] = useState(null);
  const [editingCommentId, setEditingCommentId] = useState(null);
  const [replyingToId, setReplyingToId] = useState(null);

  // Drawer
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [onlyMyComments, setOnlyMyComments] = useState(false);
  const [onlyPendingComments, setOnlyPendingComments] = useState(false);
  const [commentAuthorFilter, setCommentAuthorFilter] = useState('all');
  const [commentCategoryFilter, setCommentCategoryFilter] = useState('all');
  const [exportAllAuthors, setExportAllAuthors] = useState(false);

  // Modals
  const [authorModalOpen, setAuthorModalOpen] = useState(false);
  const pendingAuthorCbRef = useRef(null);
  const [iterationModalOpen, setIterationModalOpen] = useState(false);
  const [approvalGateState, setApprovalGateState] = useState(null); // { iterId, meta, blockers }
  const [projectSummaryId, setProjectSummaryId] = useState(null);
  const [projectMetaModal, setProjectMetaModal] = useState(null); // { mode: 'edit'|'create', projectId }
  const [snapshotModalOpen, setSnapshotModalOpen] = useState(false);
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [summaryModalOpen, setSummaryModalOpen] = useState(false);
  const [aiExportModalOpen, setAiExportModalOpen] = useState(false);
  const [lightboxImage, setLightboxImage] = useState(null);

  // Selection popover (Visual Markdown)
  const [selectionPopover, setSelectionPopover] = useState(null); // { top, left, target }

  // Notifications
  const [toasts, setToasts] = useState([]);
  const [autoRefreshNotifs, setAutoRefreshNotifs] = useState([]);
  const notifCounterRef = useRef(1);

  const showToast = useCallback((message) => {
    const id = notifCounterRef.current++;
    setToasts((prev) => [...prev, { id, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  const showAutoRefreshNotification = useCallback((opts) => {
    const id = notifCounterRef.current++;
    const time = new Date().toTimeString().slice(0, 8);
    const duration = typeof opts.durationMs === 'number' ? opts.durationMs : 5500;
    const item = {
      id,
      variant: opts.variant || 'info',
      title: opts.title || 'Auto-refresco',
      message: opts.message || '',
      showCommentsAction: Boolean(opts.showCommentsAction),
      actionLabel: opts.actionLabel || '',
      onAction: typeof opts.onAction === 'function' ? opts.onAction : null,
      time
    };
    setAutoRefreshNotifs((prev) => [...prev.slice(-2), item]);
    setTimeout(() => {
      setAutoRefreshNotifs((prev) => prev.filter((n) => n.id !== id));
    }, duration);
  }, []);

  const dismissAutoRefreshNotif = useCallback((id) => {
    setAutoRefreshNotifs((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const diffScrollRef = useRef(null);
  const importFilesInputRef = useRef(null);
  const activeChangeIdxRef = useRef(-1);
  const activeCommentIdxRef = useRef(-1);

  // Derived active project & iterations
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

  // Keep refs for auto-refresh callback
  const liveStateRef = useRef({});
  liveStateRef.current = {
    screen,
    workspace,
    activeProject,
    targetIteration,
    baseIteration,
    includeBaseOpenThreads,
    openComposer,
    editingCommentId,
    replyingToId
  };

  // Helper: ensure author name before mutation
  const ensureAuthorName = useCallback((cb) => {
    const current = feedbackMgr.getAuthor();
    if (current) {
      cb(current);
      return;
    }
    pendingAuthorCbRef.current = cb;
    setAuthorModalOpen(true);
  }, [feedbackMgr]);

  // Load feedback into FeedbackManager for the active (target, base, includeBaseOpenThreads) tuple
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
    bumpFeedback();
  }, [feedbackMgr, bumpFeedback]);

  // Compute comparison whenever active iterations or options change
  const comparison = useMemo(() => {
    if (!targetIteration) return null;
    return ProjectLoader.computeComparison(
      baseIteration ? baseIteration.textMap : {},
      targetIteration.textMap,
      { includeNonMd, ignoreWhitespace, baselineOnly }
    );
  }, [baseIteration, targetIteration, includeNonMd, ignoreWhitespace, baselineOnly]);

  // Auto-select valid active file when comparison changes
  useEffect(() => {
    if (!comparison) {
      setActivePath(null);
      return;
    }
    const stillExists = activePath && comparison.files.some((f) => f.path === activePath);
    if (!stillExists) {
      const preferred = baselineOnly
        ? comparison.files[0]
        : comparison.files.find((f) => f.status !== 'unchanged') || comparison.files[0];
      setActivePath(preferred ? preferred.path : null);
    }
    activeChangeIdxRef.current = -1;
  }, [comparison, baselineOnly]); // eslint-disable-line react-hooks/exhaustive-deps

  // Filtered file list
  const filteredFiles = useMemo(() => {
    if (!comparison) return [];
    const q = searchQuery.trim().toLowerCase();
    return comparison.files.filter((f) => {
      if (q && f.path.toLowerCase().indexOf(q) === -1) return false;
      if (filterStatus === 'changed') return f.status !== 'unchanged';
      if (filterStatus === 'modified') return f.status === 'modified';
      if (filterStatus === 'added') return f.status === 'added';
      if (filterStatus === 'deleted') return f.status === 'deleted';
      if (filterStatus === 'has_comments') {
        return feedbackMgr.getComments({ onlyRoot: true }).some(
          (c) => c.file === f.path || (f.oldPath && c.file === f.oldPath)
        );
      }
      if (filterStatus === 'has_blockers') {
        return feedbackMgr
          .getComments({ onlyRoot: true, resolution: 'open' })
          .some((c) => (c.file === f.path || (f.oldPath && c.file === f.oldPath)) && c.category === 'blocker');
      }
      return true;
    });
  }, [comparison, searchQuery, filterStatus, feedbackMgr, feedbackVersion]);

  const activeFile = useMemo(
    () => (comparison && activePath ? comparison.files.find((f) => f.path === activePath) || null : null),
    [comparison, activePath]
  );

  const activeFileEvolution = useMemo(
    () => (activeProject && activeFile ? ProjectLoader.computeFileEvolution(activeProject, activeFile.path) : []),
    [activeProject, activeFile]
  );

  // Relocated comments for active file (including oldPath when renamed)
  const { rootFileComments, relocMap, effectiveFileComments } = useMemo(() => {
    if (!activeFile) {
      return { rootFileComments: [], relocMap: {}, effectiveFileComments: [] };
    }
    const roots = feedbackMgr.getComments({ onlyRoot: true }).filter(
      (c) => c.file === activeFile.path || (activeFile.oldPath && c.file === activeFile.oldPath)
    );
    const rMap = CommentRelocator.relocateCommentsForFile(roots, activeFile);
    const eff = roots.map((c) => {
      const r = rMap[c.id];
      if (!r || c.scope === 'file') return c;
      return { ...c, side: r.side, lineNumber: r.lineNumber, _relocStatus: r.status };
    });
    return { rootFileComments: roots, relocMap: rMap, effectiveFileComments: eff };
  }, [activeFile, feedbackMgr, feedbackVersion]);

  // Auto-refresh controller
  const autoRefreshCtrlRef = useRef(null);
  const [autoRefreshState, setAutoRefreshState] = useState({
    enabled: true,
    intervalSec: AutoRefreshController.DEFAULT_INTERVAL_SEC,
    running: false,
    inFlight: false,
    paused: false,
    available: false
  });
  const [autoRefreshSecInput, setAutoRefreshSecInput] = useState(
    String(AutoRefreshController.DEFAULT_INTERVAL_SEC)
  );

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

        // Update cached feedback entries + updated iteration.json + new iterations inside project
        setWorkspace((prev) => ({
          ...prev,
          projects: prev.projects.map((p) => {
            if (p.id !== proj.id) return p;
            const metaPatchMap = Object.create(null);
            scan.updatedMetas.forEach((u) => { metaPatchMap[u.id] = u.nextMeta; });
            let nextIters = p.iterations.map((it) => {
              let updated = it;
              if (it.id === tgt.id) updated = { ...updated, feedbackJsonEntries: jsonEntries };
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
              setSelectedBaseId(tgt.id);
              setSelectedTargetId(newest.id);
              setFilterStatus('changed');
              setExpandedHunks(new Set());
              setExpandedThreads(new Set());
              setOpenComposer(null);
              loadIterationFeedback(proj.id, newest, tgt, true, false);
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
  }, [feedbackMgr, bumpFeedback, showAutoRefreshNotification, showToast]);

  useEffect(() => {
    const ctrl = AutoRefreshController.create({
      storage: safeStorage,
      canRun: () => {
        const s = liveStateRef.current;
        return Boolean(s.screen === 'workspace' && s.workspace.rootDirHandle && !s.workspace.isSnapshotMode && s.targetIteration);
      },
      onTick: () => refreshFeedbackFromDisk({ isAuto: true, silentIfNoChanges: true }),
      onStateChange: (st) => {
        setAutoRefreshState(st);
        setAutoRefreshSecInput(String(st.intervalSec));
      }
    });
    autoRefreshCtrlRef.current = ctrl;
    ctrl.sync(false);
    return () => ctrl.stop();
  }, [safeStorage, refreshFeedbackFromDisk]);

  useEffect(() => {
    if (autoRefreshCtrlRef.current) {
      autoRefreshCtrlRef.current.sync(false);
    }
  }, [screen, workspace.rootDirHandle, workspace.isSnapshotMode, selectedTargetId]);

  useEffect(() => {
    function handleVisibility() {
      if (autoRefreshCtrlRef.current) {
        autoRefreshCtrlRef.current.setPaused(Boolean(document.hidden));
      }
    }
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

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

  // Helper: confirm discarding dirty feedback before switching iteration/project/folder
  const confirmLeaveIfDirty = useCallback(() => {
    if (!feedbackMgr.isDirty()) return true;
    return window.confirm('Tienes cambios en tus comentarios que aún no has guardado en JSON. ¿Seguro que quieres continuar y descartarlos?');
  }, [feedbackMgr]);

  // Open a project (defaults to latest iteration vs previous, or explicit targetId)
  const openProject = useCallback((projectObj, explicitTargetId = null, forceSkipDirty = false) => {
    if (!projectObj) return;
    if (!forceSkipDirty && !confirmLeaveIfDirty()) return;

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
    setFilterStatus(pair.baseId ? 'changed' : 'all');
    setExpandedHunks(new Set());
    setExpandedThreads(new Set());
    setOpenComposer(null);
    setEditingCommentId(null);
    setReplyingToId(null);
    setSelectionPopover(null);
    setIncludeBaseOpenThreads(true);
    setScreen('workspace');

    loadIterationFeedback(projectObj.id, tgt, bs, true, false);
  }, [confirmLeaveIfDirty, loadIterationFeedback]);

  // Load workspace from dropped/picked folder entries
  const handleWorkspaceLoaded = useCallback((entries, dirHandle) => {
    const res = ProjectLoader.classifyWorkspaceEntries(entries);
    if (!res.ok) {
      showToast(res.error || 'No se encontraron iteraciones válidas.');
      return;
    }

    const nextWs = {
      mode: res.mode,
      workspaceName: res.workspaceName,
      projects: res.projects,
      rootDirHandle: dirHandle || null,
      isSnapshotMode: false,
      reportMeta: { title: res.workspaceName },
      snapshotGeneratedAt: ''
    };
    setWorkspace(nextWs);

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
  }, [feedbackMgr, bumpFeedback, openProject, showToast, showAutoRefreshNotification]);

  // Boot from embedded Schema v2.0 Snapshot HTML if present
  useEffect(() => {
    const el = document.getElementById('embedded-diff-data');
    if (!el || !el.textContent || el.textContent.trim() === 'null') return;
    try {
      const snap = JSON.parse(el.textContent);
      if (!snap || snap.schemaVersion !== '2.0' || !snap.project || !Array.isArray(snap.project.iterations)) {
        return;
      }
      const proj = {
        ...snap.project,
        dirSegments: []
      };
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
      setFilterStatus(pair.baseId ? 'changed' : 'all');
      setIncludeBaseOpenThreads(true);
      setScreen('workspace');

      const tgt = proj.iterations.find((it) => it.id === pair.targetId) || null;
      const bs = pair.baseId ? proj.iterations.find((it) => it.id === pair.baseId) || null : null;
      loadIterationFeedback(proj.id, tgt, bs, true, true);
    } catch {
      showToast('Error al leer los datos incrustados del informe.');
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Iteration switches inside workspace
  const handleSelectTargetIteration = useCallback((nextTargetId) => {
    if (!activeProject || nextTargetId === selectedTargetId) return;
    if (!confirmLeaveIfDirty()) return;

    const nextBaseId = IterationModel.getDefaultBaseForTarget(activeProject.iterations, nextTargetId);
    const tgt = activeProject.iterations.find((it) => it.id === nextTargetId) || null;
    const bs = nextBaseId ? activeProject.iterations.find((it) => it.id === nextBaseId) || null : null;

    setSelectedTargetId(nextTargetId);
    setSelectedBaseId(nextBaseId);
    setFilterStatus(nextBaseId ? 'changed' : 'all');
    setExpandedHunks(new Set());
    setExpandedThreads(new Set());
    setOpenComposer(null);
    setEditingCommentId(null);
    setReplyingToId(null);
    setSelectionPopover(null);
    loadIterationFeedback(activeProject.id, tgt, bs, includeBaseOpenThreads, workspace.isSnapshotMode);
  }, [activeProject, selectedTargetId, confirmLeaveIfDirty, includeBaseOpenThreads, workspace.isSnapshotMode, loadIterationFeedback]);

  const handleSelectBaseIteration = useCallback((nextBaseId) => {
    if (!activeProject || nextBaseId === selectedBaseId) return;
    const bs = nextBaseId ? activeProject.iterations.find((it) => it.id === nextBaseId) || null : null;
    setSelectedBaseId(nextBaseId);
    setFilterStatus(nextBaseId ? 'changed' : 'all');
    setExpandedHunks(new Set());
    setOpenComposer(null);
    setSelectionPopover(null);

    if (!feedbackMgr.isDirty()) {
      loadIterationFeedback(activeProject.id, targetIteration, bs, includeBaseOpenThreads, workspace.isSnapshotMode);
    }
  }, [activeProject, selectedBaseId, feedbackMgr, targetIteration, includeBaseOpenThreads, workspace.isSnapshotMode, loadIterationFeedback]);

  const handleToggleInheritBaseThreads = useCallback(() => {
    if (!confirmLeaveIfDirty()) return;
    const next = !includeBaseOpenThreads;
    setIncludeBaseOpenThreads(next);
    loadIterationFeedback(activeProject ? activeProject.id : '', targetIteration, baseIteration, next, workspace.isSnapshotMode);
  }, [confirmLeaveIfDirty, includeBaseOpenThreads, activeProject, targetIteration, baseIteration, workspace.isSnapshotMode, loadIterationFeedback]);

  // Commit iteration.json metadata to state + disk
  const commitIterationMeta = useCallback((iterId, nextMetaRaw) => {
    if (!activeProject) return;
    ensureAuthorName(async (authorName) => {
      const serialized = IterationModel.serializeIterationMeta(nextMetaRaw, authorName);
      const jsonText = JSON.stringify(serialized, null, 2) + '\n';

      // Update in-memory state immediately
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
  }, [activeProject, workspace.rootDirHandle, ensureAuthorName, showToast]);

  // Intercept transition to 'approved' when open blockers exist (Approval Gate)
  const handleSaveIterationMeta = useCallback((iterId, nextMetaRaw) => {
    if (!activeProject) return;
    const targetIt = activeProject.iterations.find((it) => it.id === iterId);
    const wasApproved = targetIt && targetIt.meta && targetIt.meta.status === 'approved';
    if (nextMetaRaw.status === 'approved' && !wasApproved && iterId === selectedTargetId) {
      const openBlockers = feedbackMgr.getOpenBlockers();
      if (openBlockers.length > 0) {
        setIterationModalOpen(false);
        setApprovalGateState({ iterId, meta: nextMetaRaw, blockers: openBlockers });
        return;
      }
    }
    commitIterationMeta(iterId, nextMetaRaw);
  }, [activeProject, selectedTargetId, feedbackMgr, commitIterationMeta]);

  const handleQuickStatusChange = useCallback((nextStatus) => {
    if (!targetIteration) return;
    handleSaveIterationMeta(targetIteration.id, { ...targetIteration.meta, status: nextStatus });
  }, [targetIteration, handleSaveIterationMeta]);

  // Save/create project.json metadata (Item 3.10)
  const handleProjectMetaSubmit = useCallback(({ name, slug, description }) => {
    if (!projectMetaModal) return;
    const mode = projectMetaModal.mode;

    ensureAuthorName(async (authorName) => {
      if (mode === 'create') {
        if (!workspace.rootDirHandle) {
          showToast('Necesitas abrir la carpeta con acceso directo (Edge/Chrome) para crear proyectos en disco.');
          setProjectMetaModal(null);
          return;
        }
        try {
          const sampleProj = workspace.projects[0];
          const wrapperSegments = sampleProj && sampleProj.dirSegments.length > 1
            ? sampleProj.dirSegments.slice(0, -1)
            : [];
          const newProj = await ProjectLoader.createProjectInHandle(
            workspace.rootDirHandle,
            wrapperSegments,
            { slug, name, description, author: authorName }
          );
          setWorkspace((prev) => ({
            ...prev,
            mode: prev.projects.length >= 1 ? 'multi-project' : prev.mode,
            projects: [...prev.projects, newProj].sort((a, b) => a.name.localeCompare(b.name, 'es'))
          }));
          setProjectMetaModal(null);
          showToast(`✨ Proyecto "${newProj.name}" creado en ${newProj.id}/.`);
          openProject(newProj, null, true);
        } catch (err) {
          showToast(`No se pudo crear el proyecto: ${err.message}`);
        }
        return;
      }

      // Edit existing project.json
      const targetProj = workspace.projects.find((p) => p.id === projectMetaModal.projectId);
      if (!targetProj) {
        setProjectMetaModal(null);
        return;
      }
      const nextMeta = ProjectLoader.serializeProjectMeta({
        ...(targetProj.meta || {}),
        name,
        description
      }, authorName);
      const jsonText = JSON.stringify(nextMeta, null, 2) + '\n';

      setWorkspace((prev) => ({
        ...prev,
        projects: prev.projects.map((p) =>
          p.id === targetProj.id
            ? { ...p, name: nextMeta.name, description: nextMeta.description, meta: nextMeta }
            : p
        )
      }));
      setProjectMetaModal(null);

      if (workspace.rootDirHandle) {
        try {
          await ProjectLoader.writeProjectMetaToHandle(
            workspace.rootDirHandle,
            targetProj.dirSegments,
            jsonText
          );
          showToast(`💾 Guardado ${targetProj.id}/project.json`);
          return;
        } catch {}
      }
      downloadTextFile('project.json', jsonText, 'application/json;charset=utf-8');
      showToast(`Actualizado en memoria. Descargado project.json (copiar en ${targetProj.id}/).`);
    });
  }, [projectMetaModal, workspace.rootDirHandle, workspace.projects, ensureAuthorName, openProject, showToast]);

  // Save feedback JSON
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
          feedbackMgr.markSaved();
          bumpFeedback();
          showToast(`💾 Guardado en ${targetIteration.id}/feedback/${filename}`);
          await refreshFeedbackFromDisk({ silentIfNoChanges: true });
          return;
        } catch {}
      }

      downloadTextFile(filename, jsonText, 'application/json;charset=utf-8');
      feedbackMgr.markSaved();
      bumpFeedback();
      showToast(`Feedback descargado como ${filename} (copiar en ${targetIteration.id}/feedback/).`);
    });
  }, [activeProject, targetIteration, exportAllAuthors, feedbackMgr, comparison, workspace.rootDirHandle, ensureAuthorName, bumpFeedback, refreshFeedbackFromDisk, showToast]);

  // Thread / Composer helpers
  const toggleThread = useCallback((threadKey) => {
    setExpandedThreads((prev) => {
      const next = new Set(prev);
      if (next.has(threadKey)) next.delete(threadKey);
      else next.add(threadKey);
      return next;
    });
  }, []);

  const expandThread = useCallback((threadKey) => {
    setExpandedThreads((prev) => {
      const next = new Set(prev);
      next.add(threadKey);
      return next;
    });
  }, []);

  const handleOpenComposer = useCallback((target) => {
    ensureAuthorName(() => {
      setOpenComposer(target);
      if (activePath) {
        expandThread(threadKeyForTarget(activePath, target));
      }
    });
  }, [ensureAuthorName, activePath, expandThread]);

  const handleExpandHunk = useCallback((hunkKey) => {
    setExpandedHunks((prev) => {
      const next = new Set(prev);
      next.add(hunkKey);
      return next;
    });
  }, []);

  const handleExpandAllComments = useCallback(() => {
    if (!activeFile) return;
    const p = activeFile.path;
    const nextThreads = new Set(expandedThreads);
    const nextHunks = new Set(expandedHunks);

    effectiveFileComments.forEach((c) => {
      if (c._relocStatus === 'outdated') {
        nextThreads.add(`outdated:${p}`);
        return;
      }
      nextThreads.add(threadKeyForTarget(p, c));
      if (c.lineNumber) {
        nextThreads.add(`line:${p}:before:${c.lineNumber}`);
        nextThreads.add(`line:${p}:after:${c.lineNumber}`);
      }
    });

    if (!fullContext && !baselineOnly) {
      activeFile.hunks.forEach((h) => {
        if (h.type === 'collapsed' && h.ops.some((o) => commentsForUnifiedOp(effectiveFileComments, o).length > 0)) {
          nextHunks.add(`${p}:${h.id}`);
        }
      });
      activeFile.splitHunks.forEach((h) => {
        if (h.type === 'collapsed' && h.rows.some((r) =>
          (r.left && commentsForLine(effectiveFileComments, 'before', r.left.oldLine).length > 0) ||
          (r.right && commentsForLine(effectiveFileComments, 'after', r.right.newLine).length > 0)
        )) {
          nextHunks.add(`${p}:${h.id}`);
        }
      });
    }

    if (activeFile.isMarkdown) {
      const blks = MarkdownVisualDiff.diffMarkdownBlocks(activeFile.oldText, activeFile.newText, {
        docPath: activeFile.path,
        beforeAssets: baseIteration ? baseIteration.assets : {},
        afterAssets: targetIteration ? targetIteration.assets : {},
        sharedAssets: activeProject ? activeProject.sharedAssets : {},
        baselineOnly
      });
      const mapped = mapCommentsToBlocks(blks, effectiveFileComments);
      Object.keys(mapped).forEach((bIdx) => {
        if (mapped[bIdx].length > 0) nextThreads.add(`blk:${p}:${bIdx}`);
      });
      if (!fullContext && !baselineOnly) {
        MarkdownVisualDiff.buildVisualHunks(blks, 1).forEach((vh) => {
          if (vh.type === 'collapsed' && vh.blocks.some((b) => mapped[b.blockIndex] && mapped[b.blockIndex].length > 0)) {
            nextHunks.add(`${p}:${vh.id}`);
          }
        });
      }
    }

    setExpandedThreads(nextThreads);
    setExpandedHunks(nextHunks);
  }, [activeFile, effectiveFileComments, expandedThreads, expandedHunks, fullContext, baselineOnly, baseIteration, targetIteration, activeProject]);

  const handleCollapseAllComments = useCallback(() => {
    if (!activePath) return;
    setExpandedThreads((prev) => {
      const next = new Set(prev);
      Array.from(next).forEach((k) => {
        if (
          k === `file:${activePath}` ||
          k === `outdated:${activePath}` ||
          k.indexOf(`blk:${activePath}:`) === 0 ||
          k.indexOf(`line:${activePath}:`) === 0
        ) {
          next.delete(k);
        }
      });
      return next;
    });
    setOpenComposer(null);
    setEditingCommentId(null);
    setReplyingToId(null);
  }, [activePath]);

  // Comment actions passed down to CommentThread / CommentCard
  const commentActions = useMemo(() => ({
    editingCommentId,
    replyingToId,
    isCommentResolved: (id) => feedbackMgr.isCommentResolved(id),
    getResolution: (id) => feedbackMgr.getCommentResolution(id),
    getReplies: (id) => feedbackMgr.getReplies(id),
    onNotify: showToast,
    onStartEdit: (id) => setEditingCommentId(id),
    onCancelEdit: () => setEditingCommentId(null),
    onSaveEdit: (id, patch) => {
      feedbackMgr.updateComment(id, patch);
      setEditingCommentId(null);
      bumpFeedback();
    },
    onDelete: (id) => {
      feedbackMgr.deleteComment(id);
      bumpFeedback();
    },
    onToggleResolve: (id, status) => {
      ensureAuthorName(() => {
        feedbackMgr.setCommentResolution(id, status);
        bumpFeedback();
      });
    },
    onStartReply: (id) => {
      ensureAuthorName(() => {
        setReplyingToId((prev) => (prev === id ? null : id));
      });
    },
    onCancelReply: () => setReplyingToId(null),
    onSendReply: (parentId, txt) => {
      ensureAuthorName((authorName) => {
        feedbackMgr.addReply(parentId, { author: authorName, text: txt });
        setReplyingToId(null);
        bumpFeedback();
      });
    },
    onSubmitNew: ({ target, text, category, suggestion }) => {
      ensureAuthorName((authorName) => {
        const anchor = activeFile && target.lineNumber
          ? CommentRelocator.captureAnchor(activeFile, target.side, target.lineNumber, target.quote || null)
          : null;
        feedbackMgr.addComment({
          file: activePath,
          scope: target.scope,
          side: target.side,
          lineNumber: target.lineNumber,
          blockIndex: target.blockIndex,
          excerpt: target.selectedText || target.excerpt,
          anchor,
          suggestion,
          category,
          author: authorName,
          text
        });
        expandThread(threadKeyForTarget(activePath, target));
        setOpenComposer(null);
        bumpFeedback();
      });
    },
    onCancelNew: () => setOpenComposer(null)
  }), [editingCommentId, replyingToId, feedbackMgr, feedbackVersion, activeFile, activePath, ensureAuthorName, expandThread, bumpFeedback, showToast]);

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

  // Navigate prev/next change
  const navigateChange = useCallback((delta) => {
    const scrollEl = diffScrollRef.current;
    if (!scrollEl) return;
    const anchors = Array.from(scrollEl.querySelectorAll('.change-anchor'));
    if (anchors.length === 0) return;
    activeChangeIdxRef.current = (activeChangeIdxRef.current + delta + anchors.length) % anchors.length;
    anchors[activeChangeIdxRef.current].scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, []);

  const navigateOpenComment = useCallback((delta) => {
    if (!activeFile) return;
    const openComments = effectiveFileComments.filter((c) => !feedbackMgr.isCommentResolved(c.id));
    if (openComments.length === 0) {
      showToast('No hay comentarios abiertos en este archivo.');
      return;
    }
    activeCommentIdxRef.current = (activeCommentIdxRef.current + delta + openComments.length) % openComments.length;
    const targetC = openComments[activeCommentIdxRef.current];
    const reloc = relocMap[targetC.id] || null;
    const tKey = reloc && reloc.status === 'outdated'
      ? `outdated:${activeFile.path}`
      : threadKeyForTarget(activeFile.path, targetC);
    expandThread(tKey);
    setTimeout(() => {
      const scrollEl = diffScrollRef.current;
      if (!scrollEl) return;
      const el = scrollEl.querySelector(`[data-thread-key="${CSS.escape(tKey)}"]`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.classList.remove('flash-highlight');
        void el.offsetWidth;
        el.classList.add('flash-highlight');
      }
    }, 40);
  }, [activeFile, effectiveFileComments, feedbackMgr, relocMap, expandThread, showToast]);

  // Keyboard shortcuts
  useEffect(() => {
    function handleKeyDown(e) {
      if (e.altKey && e.shiftKey && e.key === 'ArrowUp') { e.preventDefault(); navigateOpenComment(-1); return; }
      if (e.altKey && e.shiftKey && e.key === 'ArrowDown') { e.preventDefault(); navigateOpenComment(1); return; }
      if (e.altKey && e.key === 'ArrowUp') { e.preventDefault(); navigateChange(-1); }
      if (e.altKey && e.key === 'ArrowDown') { e.preventDefault(); navigateChange(1); }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        if (comparison && screen === 'workspace') {
          e.preventDefault();
          setSearchModalOpen(true);
        }
      }
      if (e.key === 'Escape') {
        setSearchModalOpen(false);
        setSummaryModalOpen(false);
        setSnapshotModalOpen(false);
        setAuthorModalOpen(false);
        setAiExportModalOpen(false);
        setIterationModalOpen(false);
        setApprovalGateState(null);
        setProjectSummaryId(null);
        setProjectMetaModal(null);
        setLightboxImage(null);
        setSelectionPopover(null);
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [navigateChange, navigateOpenComment, comparison, screen]);

  // Visual Markdown inline text selection popover
  const handleVisualMouseUp = useCallback(() => {
    setTimeout(() => {
      if (viewMode !== 'visual' || !activeFile || !diffScrollRef.current) {
        setSelectionPopover(null);
        return;
      }
      const sel = window.getSelection ? window.getSelection() : null;
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        setSelectionPopover(null);
        return;
      }
      const range = sel.getRangeAt(0);
      const scrollEl = diffScrollRef.current;
      if (!scrollEl.contains(range.startContainer) || !scrollEl.contains(range.endContainer)) {
        setSelectionPopover(null);
        return;
      }
      const blkA = findAncestorWithClass(range.startContainer, 'md-block-content', scrollEl);
      const blkB = findAncestorWithClass(range.endContainer, 'md-block-content', scrollEl);
      if (!blkA || blkA !== blkB) {
        setSelectionPopover(null);
        return;
      }
      const blkStatus = blkA.getAttribute('data-block-status') || 'equal';
      if (blkStatus !== 'deleted' && (isInsideTag(range.startContainer, 'DEL', blkA) || isInsideTag(range.endContainer, 'DEL', blkA))) {
        setSelectionPopover(null);
        return;
      }
      const exact = sel.toString().replace(/\s+/g, ' ').trim();
      if (exact.length < 2 || exact.length > 300) {
        setSelectionPopover(null);
        return;
      }

      const blockIdx = Number(blkA.getAttribute('data-block-index'));
      const side = blkA.getAttribute('data-block-side') || 'after';
      const rangeAttr = (blkA.getAttribute('data-line-range') || '1:1').split(':');
      const startLn = Number(rangeAttr[0]) || 1;
      const endLn = Number(rangeAttr[1]) || startLn;

      const nodes = collectSelectableTextNodes(blkA, blkStatus !== 'deleted');
      let full = '';
      let startChar = -1;
      for (let i = 0; i < nodes.length; i++) {
        if (nodes[i] === range.startContainer) startChar = full.length + range.startOffset;
        full += nodes[i].nodeValue;
      }
      if (startChar === -1) startChar = full.toLowerCase().indexOf(exact.toLowerCase());
      const prefix = startChar > 0 ? full.slice(Math.max(0, startChar - 32), startChar) : '';
      const suffix = startChar >= 0 ? full.slice(startChar + exact.length, startChar + exact.length + 32) : '';

      const resolvedLn = resolveSelectionLineNumber(activeFile, side, startLn, endLn, exact);
      const rect = range.getBoundingClientRect();

      setSelectionPopover({
        top: Math.max(8, rect.top - 42),
        left: Math.min(window.innerWidth - 270, Math.max(8, rect.left)),
        target: {
          scope: 'block',
          side,
          lineNumber: resolvedLn,
          blockIndex: blockIdx,
          excerpt: exact.slice(0, 180),
          selectedText: exact,
          quote: { exact, prefix, suffix }
        }
      });
    }, 10);
  }, [viewMode, activeFile]);

  const openFromSelection = useCallback((suggestMode) => {
    if (!selectionPopover) return;
    const tgt = { ...selectionPopover.target, initialSuggestMode: Boolean(suggestMode) };
    if (window.getSelection) {
      try { window.getSelection().removeAllRanges(); } catch {}
    }
    setSelectionPopover(null);
    handleOpenComposer(tgt);
  }, [selectionPopover, handleOpenComposer]);

  // Jump from Drawer to Comment
  const handleJumpToComment = useCallback((c, effSide, effLine, reloc) => {
    setActivePath(c.file);
    const effComment = { ...c, side: effSide, lineNumber: effLine };
    const tKey = reloc && reloc.status === 'outdated'
      ? `outdated:${c.file}`
      : threadKeyForTarget(c.file, effComment);

    const nextThreads = new Set(expandedThreads);
    const nextHunks = new Set(expandedHunks);
    nextThreads.add(tKey);
    if (effLine) {
      nextThreads.add(`line:${c.file}:${effSide || 'after'}:${effLine}`);
    }

    const targetF = comparison ? comparison.files.find((f) => f.path === c.file) : null;
    if (targetF) {
      if (!fullContext && !baselineOnly) {
        targetF.hunks.forEach((h) => {
          if (h.type === 'collapsed' && h.ops.some((o) => commentsForUnifiedOp([effComment], o).length > 0)) {
            nextHunks.add(`${c.file}:${h.id}`);
          }
        });
        targetF.splitHunks.forEach((h) => {
          if (h.type === 'collapsed' && h.rows.some((r) =>
            (r.left && commentsForLine([effComment], 'before', r.left.oldLine).length > 0) ||
            (r.right && commentsForLine([effComment], 'after', r.right.newLine).length > 0)
          )) {
            nextHunks.add(`${c.file}:${h.id}`);
          }
        });
      }
      if (targetF.isMarkdown) {
        const blks = MarkdownVisualDiff.diffMarkdownBlocks(targetF.oldText, targetF.newText, {
          docPath: targetF.path,
          beforeAssets: baseIteration ? baseIteration.assets : {},
          afterAssets: targetIteration ? targetIteration.assets : {},
          sharedAssets: activeProject ? activeProject.sharedAssets : {},
          baselineOnly
        });
        const mapped = mapCommentsToBlocks(blks, [{ ...effComment, _relocStatus: reloc ? reloc.status : 'exact' }]);
        Object.keys(mapped).forEach((bIdx) => {
          if (mapped[bIdx].length > 0) nextThreads.add(`blk:${c.file}:${bIdx}`);
        });
        if (!fullContext && !baselineOnly) {
          MarkdownVisualDiff.buildVisualHunks(blks, 1).forEach((vh) => {
            if (vh.type === 'collapsed' && vh.blocks.some((b) => mapped[b.blockIndex] && mapped[b.blockIndex].length > 0)) {
              nextHunks.add(`${c.file}:${vh.id}`);
            }
          });
        }
      }
    }

    setExpandedThreads(nextThreads);
    setExpandedHunks(nextHunks);

    setTimeout(() => {
      const scrollEl = diffScrollRef.current;
      if (!scrollEl) return;
      const el = scrollEl.querySelector(`[data-thread-key="${CSS.escape(tKey)}"]`) ||
        scrollEl.querySelector('.comment-thread');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 50);
  }, [comparison, expandedThreads, expandedHunks, fullContext, baselineOnly, baseIteration, targetIteration, activeProject]);

  // Jump from Search modal to match
  const handleJumpToSearchMatch = useCallback((filePath, match) => {
    setSearchModalOpen(false);
    setActivePath(filePath);
    const targetF = comparison ? comparison.files.find((f) => f.path === filePath) : null;
    if (targetF && !fullContext && !baselineOnly) {
      setExpandedHunks((prev) => {
        const next = new Set(prev);
        targetF.hunks.forEach((h) => {
          if (h.type === 'collapsed' && h.ops.some((o) =>
            (match.newLine != null && o.newLine === match.newLine) ||
            (match.oldLine != null && o.oldLine === match.oldLine)
          )) next.add(`${filePath}:${h.id}`);
        });
        targetF.splitHunks.forEach((h) => {
          if (h.type === 'collapsed' && h.rows.some((r) =>
            (match.newLine != null && r.right && r.right.newLine === match.newLine) ||
            (match.oldLine != null && r.left && r.left.oldLine === match.oldLine)
          )) next.add(`${filePath}:${h.id}`);
        });
        return next;
      });
    }

    setTimeout(() => {
      const scrollEl = diffScrollRef.current;
      if (!scrollEl) return;
      const sel = match.newLine != null
        ? `tr[data-new-line="${match.newLine}"]`
        : `tr[data-old-line="${match.oldLine}"]`;
      let el = scrollEl.querySelector(sel);
      if (!el) {
        const targetLn = match.newLine != null ? match.newLine : match.oldLine;
        const blks = Array.from(scrollEl.querySelectorAll('.md-block-wrap[data-line-range]'));
        el = blks.find((b) => {
          const parts = b.getAttribute('data-line-range').split(':');
          return targetLn >= Number(parts[0]) && targetLn <= Number(parts[1]);
        });
      }
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.classList.remove('flash-highlight');
        void el.offsetWidth;
        el.classList.add('flash-highlight');
      }
    }, 50);
  }, [comparison, fullContext, baselineOnly]);

  // Snapshot Export (Schema v2.0)
  const handleConfirmSnapshot = useCallback(({ title, note, includeComments, includeAllIterations }) => {
    if (!activeProject || !targetIteration) return;
    const shell = (typeof window !== 'undefined' && window.__INITIAL_SHELL_HTML__) || '';
    if (!shell) {
      showToast('Plantilla HTML no disponible para exportar.');
      return;
    }

    const currentTargetFeedback = includeComments
      ? feedbackMgr.exportFeedbackJson({
          onlyCurrentAuthor: false,
          reportMeta: { title },
          totalFiles: comparison ? comparison.stats.totalFiles : 0
        })
      : null;

    const payload = SnapshotExporter.buildProjectSnapshotPayload({
      project: activeProject,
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
    setSnapshotModalOpen(false);
    showToast('Informe HTML autocontenido (v2.0) descargado.');
  }, [activeProject, targetIteration, selectedBaseId, selectedTargetId, feedbackMgr, comparison, bumpFeedback, showToast]);

  // Import N JSON files manually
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

  // Meta for summaries / AI exports
  const activeReportMeta = useMemo(() => {
    const st = targetIteration ? IterationModel.getIterationStatusInfo(targetIteration.meta.status) : null;
    return {
      title: activeProject && targetIteration
        ? `${activeProject.name} — ${targetIteration.meta.title}`
        : (workspace.reportMeta && workspace.reportMeta.title) || 'Revisión de cambios',
      projectName: activeProject ? activeProject.name : '',
      iterationLabel: targetIteration ? targetIteration.id : '',
      iterationStatusLabel: st ? `${st.icon} ${st.label}` : ''
    };
  }, [activeProject, targetIteration, workspace.reportMeta]);

  const statusSummary = useMemo(() => {
    if (!summaryModalOpen || !comparison) return null;
    return feedbackMgr.buildStatusSummary(comparison.files, activeReportMeta);
  }, [summaryModalOpen, comparison, feedbackMgr, feedbackVersion, activeReportMeta]);

  const allRootComments = feedbackMgr.getComments({ onlyRoot: true });
  const openRootComments = feedbackMgr.getComments({ onlyRoot: true, resolution: 'open' });
  const badgeText = openRootComments.length === allRootComments.length
    ? String(allRootComments.length)
    : `${openRootComments.length}/${allRootComments.length}`;

  const myCount = author
    ? allRootComments.filter((c) => ProjectLoader.stripAccents(c.author) === ProjectLoader.stripAccents(author)).length
    : 0;

  const reviewedCount = comparison
    ? comparison.files.filter((f) => feedbackMgr.isReviewed(f.path)).length
    : 0;

  const getFileCommentBadge = useCallback((filePath) => {
    const fObj = comparison ? comparison.files.find((f) => f.path === filePath) : null;
    const list = feedbackMgr.getComments({ onlyRoot: true }).filter(
      (c) => c.file === filePath || (fObj && fObj.oldPath && c.file === fObj.oldPath)
    );
    if (list.length === 0) return null;
    const open = list.filter((c) => !feedbackMgr.isCommentResolved(c.id));
    const hasBlocker = open.some((c) => c.category === 'blocker');
    if (open.length === 0) return { text: `✓ ${list.length}`, hasBlocker: false };
    return { text: `${hasBlocker ? '🔴 ' : '💬 '}${open.length}`, hasBlocker };
  }, [comparison, feedbackMgr, feedbackVersion]);

  const handleChangeFolder = useCallback(() => {
    if (!confirmLeaveIfDirty()) return;
    if (feedbackMgr.isDirty()) feedbackMgr.markSaved();
    setWorkspace((prev) => ({ ...prev, rootDirHandle: null, isSnapshotMode: false }));
    setScreen('landing');
    bumpFeedback();
  }, [confirmLeaveIfDirty, feedbackMgr, bumpFeedback]);

  const handleBackToProjects = useCallback(() => {
    if (!confirmLeaveIfDirty()) return;
    setScreen('projects');
  }, [confirmLeaveIfDirty]);

  // Render Landing or Project Picker
  if (screen === 'landing') {
    return (
      <>
        <LandingView
          author={author}
          onAuthorChange={setAuthor}
          onToggleTheme={toggleTheme}
          onWorkspaceLoaded={handleWorkspaceLoaded}
          onVirtualWorkspaceLoaded={handleVirtualWorkspaceLoaded}
          onError={showToast}
        />
        <ToastStack toasts={toasts} />
      </>
    );
  }

  if (screen === 'projects') {
    const summaryProj = projectSummaryId ? workspace.projects.find((x) => x.id === projectSummaryId) || null : null;
    const editingProj = projectMetaModal && projectMetaModal.projectId
      ? workspace.projects.find((x) => x.id === projectMetaModal.projectId) || null
      : null;

    return (
      <>
        <ProjectPickerView
          workspaceName={workspace.workspaceName}
          projects={workspace.projects}
          author={author}
          hasDirHandle={Boolean(workspace.rootDirHandle)}
          onEditAuthor={() => setAuthorModalOpen(true)}
          onToggleTheme={toggleTheme}
          onChangeFolder={handleChangeFolder}
          onSelectProject={(projId, iterId) => {
            const p = workspace.projects.find((x) => x.id === projId);
            if (p) openProject(p, iterId, true);
          }}
          onCreateProject={() => setProjectMetaModal({ mode: 'create', projectId: null })}
          onEditProject={(projId) => setProjectMetaModal({ mode: 'edit', projectId: projId })}
          onOpenProjectSummary={(projId) => setProjectSummaryId(projId)}
        />
        <AuthorModal
          open={authorModalOpen}
          initialAuthor={author}
          onSave={(val) => {
            setAuthor(val);
            setAuthorModalOpen(false);
            if (pendingAuthorCbRef.current) {
              const cb = pendingAuthorCbRef.current;
              pendingAuthorCbRef.current = null;
              cb(val);
            }
          }}
          onClose={() => {
            pendingAuthorCbRef.current = null;
            setAuthorModalOpen(false);
          }}
        />
        <ProjectSummaryModal
          open={Boolean(summaryProj)}
          project={summaryProj}
          includeNonMd={includeNonMd}
          isSnapshotMode={workspace.isSnapshotMode}
          onClose={() => setProjectSummaryId(null)}
          onSelectIteration={(iterId) => {
            if (summaryProj) openProject(summaryProj, iterId, true);
          }}
          onEditProject={summaryProj ? () => {
            setProjectSummaryId(null);
            setProjectMetaModal({ mode: 'edit', projectId: summaryProj.id });
          } : null}
          onNotify={showToast}
        />
        <ProjectMetaModal
          open={Boolean(projectMetaModal)}
          mode={projectMetaModal ? projectMetaModal.mode : 'edit'}
          initialProject={editingProj}
          onClose={() => setProjectMetaModal(null)}
          onSubmit={handleProjectMetaSubmit}
        />
        <ToastStack toasts={toasts} />
      </>
    );
  }

  // Workspace Screen
  const outdatedComments = effectiveFileComments.filter((c) => c._relocStatus === 'outdated');
  const topComments = effectiveFileComments.filter((c) => c.scope === 'file');
  const fileTarget = { scope: 'file', side: null, lineNumber: null, blockIndex: null, excerpt: '' };
  const fileThreadKey = activeFile ? threadKeyForTarget(activeFile.path, fileTarget) : '';
  const topComposer = activeFile && isSameTarget(openComposer, fileTarget);
  const effectiveMode = activeFile && !activeFile.isMarkdown && viewMode === 'visual' ? 'split' : viewMode;

  return (
    <div className="workspace-view">
      <WorkspaceHeader
        title={activeProject ? activeProject.name : 'Comparador Markdown'}
        showProjectsBack={workspace.projects.length > 1}
        onBackToProjects={handleBackToProjects}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        author={author}
        onEditAuthor={() => setAuthorModalOpen(true)}
        viewMode={viewMode}
        onViewModeChange={(m) => { setViewMode(m); setOpenComposer(null); setSelectionPopover(null); }}
        fullContext={fullContext}
        onFullContextChange={(v) => setFullContext(v)}
        ignoreWhitespace={ignoreWhitespace}
        onIgnoreWhitespaceChange={(v) => setIgnoreWhitespace(v)}
        includeNonMd={includeNonMd}
        onIncludeNonMdChange={(v) => setIncludeNonMd(v)}
        onOpenSearch={() => setSearchModalOpen(true)}
        onOpenSummary={() => setSummaryModalOpen(true)}
        onToggleDrawer={() => setDrawerOpen((v) => !v)}
        badgeText={badgeText}
        onRefreshFeedback={() => refreshFeedbackFromDisk({ silentIfNoChanges: false })}
        isSnapshotMode={workspace.isSnapshotMode}
        autoRefreshState={autoRefreshState}
        autoRefreshSecInput={autoRefreshSecInput}
        onAutoRefreshToggle={(checked) => {
          if (!autoRefreshCtrlRef.current) return;
          const st = autoRefreshCtrlRef.current.setEnabled(checked);
          showAutoRefreshNotification({
            variant: 'info',
            title: st.enabled ? '🔄 Auto-refresco activado' : '⏸️ Auto-refresco desactivado',
            message: st.enabled
              ? `Buscando nuevos comentarios en feedback/ cada ${st.intervalSec} s.`
              : 'Pulsa "🔄 Refrescar" cuando quieras buscar novedades.',
            durationMs: 4000
          });
        }}
        onAutoRefreshSecInputChange={setAutoRefreshSecInput}
        onAutoRefreshSecCommit={(val) => {
          if (!autoRefreshCtrlRef.current) return;
          const norm = autoRefreshCtrlRef.current.setIntervalSec(val);
          setAutoRefreshSecInput(String(norm));
          if (autoRefreshCtrlRef.current.getState().enabled) {
            showAutoRefreshNotification({
              variant: 'info',
              title: '🔄 Intervalo actualizado',
              message: `Se comprobará feedback/ cada ${norm} s.`,
              durationMs: 4000
            });
          }
        }}
        hasDirHandle={Boolean(workspace.rootDirHandle)}
        dirty={feedbackMgr.isDirty()}
        dirtyCount={feedbackMgr.getDirtyCount()}
        onSaveFeedback={handleSaveFeedback}
        onOpenSnapshot={() => setSnapshotModalOpen(true)}
        onPrint={() => window.print()}
        onChangeFolder={handleChangeFolder}
        onToggleTheme={toggleTheme}
      />

      {activeProject && (
        <IterationBar
          project={activeProject}
          baseId={selectedBaseId}
          targetId={selectedTargetId}
          baselineOnly={baselineOnly}
          onSelectTarget={handleSelectTargetIteration}
          onSelectBase={handleSelectBaseIteration}
          onQuickStatusChange={handleQuickStatusChange}
          onOpenIterationModal={() => setIterationModalOpen(true)}
          onOpenProjectSummary={() => setProjectSummaryId(activeProject.id)}
          canInheritBaseThreads={Boolean(baseIteration && baseOpenThreadsCount > 0)}
          includeBaseOpenThreads={includeBaseOpenThreads}
          baseOpenThreadsCount={baseOpenThreadsCount}
          onToggleInheritBaseThreads={handleToggleInheritBaseThreads}
          comparisonStats={comparison ? comparison.stats : null}
          isSnapshotMode={workspace.isSnapshotMode}
        />
      )}

      {workspace.isSnapshotMode && (
        <div className="snapshot-banner">
          <div>
            <strong>{(workspace.reportMeta && workspace.reportMeta.title) || 'Informe de cambios'}</strong>
            {workspace.reportMeta && workspace.reportMeta.note && (
              <span style={{ marginLeft: 8, color: 'var(--text-muted)' }}>
                {workspace.reportMeta.note}
              </span>
            )}
          </div>
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            Snapshot autocontenido (v2.0){workspace.snapshotGeneratedAt ? ` · Generado: ${workspace.snapshotGeneratedAt.slice(0, 10)}` : ''}
          </span>
        </div>
      )}

      <div className="main-body">
        <Sidebar
          open={sidebarOpen}
          files={filteredFiles}
          allFilesCount={comparison ? comparison.files.length : 0}
          reviewedCount={reviewedCount}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          filterStatus={filterStatus}
          onFilterStatusChange={setFilterStatus}
          baselineOnly={baselineOnly}
          activePath={activePath}
          onSelectFile={(p) => {
            setActivePath(p);
            setOpenComposer(null);
            activeChangeIdxRef.current = -1;
          }}
          isReviewed={(p) => feedbackMgr.isReviewed(p)}
          onToggleReviewed={(p, checked) => {
            feedbackMgr.toggleReviewed(p, checked);
            bumpFeedback();
          }}
          getFileCommentBadge={getFileCommentBadge}
        />

        <main className="diff-main">
          {activeFile && (
            <FileHeader
              file={activeFile}
              reviewed={feedbackMgr.isReviewed(activeFile.path)}
              fileEvolution={activeFileEvolution}
              selectedBaseId={selectedBaseId}
              selectedTargetId={selectedTargetId}
              viewMode={viewMode}
              visualSubmode={visualSubmode}
              onVisualSubmodeChange={setVisualSubmode}
              onSelectIteration={handleSelectTargetIteration}
              onToggleReviewed={(checked) => {
                feedbackMgr.toggleReviewed(activeFile.path, checked);
                bumpFeedback();
              }}
              onPrevChange={() => navigateChange(-1)}
              onNextChange={() => navigateChange(1)}
              onPrevComment={() => navigateOpenComment(-1)}
              onNextComment={() => navigateOpenComment(1)}
              onExpandAllComments={handleExpandAllComments}
              onCollapseAllComments={handleCollapseAllComments}
              onAddFileComment={() => handleOpenComposer({ scope: 'file', side: null, lineNumber: null, blockIndex: null, excerpt: '' })}
            />
          )}

          <div
            ref={diffScrollRef}
            className="diff-scroll"
            onMouseUp={handleVisualMouseUp}
            onScroll={() => setSelectionPopover(null)}
          >
            {pendingDraft && (
              <div className="draft-recovery-banner" role="status">
                <span>
                  📝 Tienes un borrador local sin guardar ({pendingDraft.draft.dirtyCount} cambio(s)
                  {pendingDraft.draft.savedAt ? ` · ${pendingDraft.draft.savedAt.slice(0, 16).replace('T', ' ')}` : ''}).
                </span>
                <div className="draft-recovery-actions">
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => {
                      feedbackMgr.applyDraft(pendingDraft.draft);
                      setPendingDraft(null);
                      bumpFeedback();
                      showToast('Borrador local restaurado.');
                    }}
                  >
                    Restaurar borrador
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      feedbackMgr.clearDraft(pendingDraft.key);
                      setPendingDraft(null);
                    }}
                  >
                    Descartar
                  </button>
                </div>
              </div>
            )}
            {!activeFile ? (
              <div className="empty-state">
                Selecciona un archivo de la izquierda para ver los cambios.
              </div>
            ) : (
              <>
                {outdatedComments.length > 0 && (
                  <div className="file-comments-section">
                    {expandedThreads.has(`outdated:${activeFile.path}`) ? (
                      <CommentThread
                        file={activeFile}
                        comments={outdatedComments}
                        composerTarget={null}
                        threadKey={`outdated:${activeFile.path}`}
                        replyTarget={null}
                        relocMap={relocMap}
                        commentActions={commentActions}
                        onHide={() => toggleThread(`outdated:${activeFile.path}`)}
                        onOpenComposer={handleOpenComposer}
                      />
                    ) : (
                      <div
                        className="outdated-comments-bar"
                        data-thread-key={`outdated:${activeFile.path}`}
                        onClick={() => toggleThread(`outdated:${activeFile.path}`)}
                      >
                        <span>⚠ {outdatedComments.length} comentario(s) desactualizado(s) de iteraciones anteriores</span>
                        <span>Ver ▾</span>
                      </div>
                    )}
                  </div>
                )}

                {(topComments.length > 0 || topComposer) && (
                  <div className="file-comments-section">
                    {expandedThreads.has(fileThreadKey) || topComposer ? (
                      <CommentThread
                        file={activeFile}
                        comments={topComments}
                        composerTarget={topComposer ? openComposer : null}
                        threadKey={fileThreadKey}
                        replyTarget={fileTarget}
                        relocMap={relocMap}
                        commentActions={commentActions}
                        onHide={() => toggleThread(fileThreadKey)}
                        onOpenComposer={handleOpenComposer}
                      />
                    ) : (
                      <div
                        className="file-comments-bar"
                        data-thread-key={fileThreadKey}
                        onClick={() => toggleThread(fileThreadKey)}
                      >
                        <span>
                          💬 {topComments.length} {topComments.length === 1 ? 'comentario general del archivo' : 'comentarios generales del archivo'}
                        </span>
                        <span style={{ color: 'var(--accent)', fontWeight: 600 }}>Ver ▾</span>
                      </div>
                    )}
                  </div>
                )}

                {effectiveMode === 'visual' && (
                  <VisualMarkdownView
                    file={activeFile}
                    beforeAssets={baseIteration ? baseIteration.assets : {}}
                    afterAssets={targetIteration ? targetIteration.assets : {}}
                    sharedAssets={activeProject ? activeProject.sharedAssets : {}}
                    beforeLabel={baseIteration ? baseIteration.id : 'Base'}
                    afterLabel={targetIteration ? targetIteration.id : 'Actual'}
                    baselineOnly={baselineOnly}
                    visualSubmode={visualSubmode}
                    fullContext={fullContext}
                    fileComments={effectiveFileComments}
                    relocMap={relocMap}
                    expandedHunks={expandedHunks}
                    expandedThreads={expandedThreads}
                    openComposer={openComposer}
                    commentActions={commentActions}
                    onExpandHunk={handleExpandHunk}
                    onToggleThread={toggleThread}
                    onExpandThread={expandThread}
                    onOpenComposer={handleOpenComposer}
                    onImageClick={setLightboxImage}
                  />
                )}

                {effectiveMode === 'split' && (
                  <SplitDiffView
                    file={activeFile}
                    beforeLabel={baseIteration ? baseIteration.id : 'Base'}
                    afterLabel={targetIteration ? targetIteration.id : 'Actual'}
                    baselineOnly={baselineOnly}
                    fullContext={fullContext}
                    fileComments={effectiveFileComments}
                    relocMap={relocMap}
                    expandedHunks={expandedHunks}
                    expandedThreads={expandedThreads}
                    openComposer={openComposer}
                    commentActions={commentActions}
                    onExpandHunk={handleExpandHunk}
                    onToggleThread={toggleThread}
                    onOpenComposer={handleOpenComposer}
                  />
                )}

                {effectiveMode === 'unified' && (
                  <UnifiedDiffView
                    file={activeFile}
                    baselineOnly={baselineOnly}
                    fullContext={fullContext}
                    fileComments={effectiveFileComments}
                    relocMap={relocMap}
                    expandedHunks={expandedHunks}
                    expandedThreads={expandedThreads}
                    openComposer={openComposer}
                    commentActions={commentActions}
                    onExpandHunk={handleExpandHunk}
                    onToggleThread={toggleThread}
                    onOpenComposer={handleOpenComposer}
                  />
                )}
              </>
            )}
          </div>
        </main>

        <CommentsDrawer
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          author={author}
          authors={feedbackMgr.getAuthors()}
          onlyMyComments={onlyMyComments}
          onToggleMyComments={() => {
            if (!onlyMyComments && !author) {
              ensureAuthorName(() => setOnlyMyComments(true));
              return;
            }
            setOnlyMyComments((v) => !v);
          }}
          onlyPendingComments={onlyPendingComments}
          onTogglePendingComments={() => setOnlyPendingComments((v) => !v)}
          authorFilter={commentAuthorFilter}
          onAuthorFilterChange={setCommentAuthorFilter}
          categoryFilter={commentCategoryFilter}
          onCategoryFilterChange={setCommentCategoryFilter}
          comments={allRootComments}
          openCount={openRootComments.length}
          myCount={myCount}
          comparisonFiles={comparison ? comparison.files : []}
          isCommentResolved={(id) => feedbackMgr.isCommentResolved(id)}
          getRepliesCount={(id) => feedbackMgr.getReplies(id).length}
          onJumpToComment={handleJumpToComment}
          onImportJsonFiles={() => {
            if (importFilesInputRef.current) {
              importFilesInputRef.current.value = '';
              importFilesInputRef.current.click();
            }
          }}
          onRefreshFeedback={() => refreshFeedbackFromDisk({ silentIfNoChanges: false })}
          hasDirHandle={Boolean(workspace.rootDirHandle)}
          onCopyMdSummary={() => {
            const md = feedbackMgr.exportMarkdownSummary({ reportMeta: activeReportMeta });
            if (navigator.clipboard && navigator.clipboard.writeText) {
              navigator.clipboard.writeText(md)
                .then(() => showToast('Resumen Markdown copiado al portapapeles.'))
                .catch(() => downloadTextFile('resumen_feedback.md', md, 'text/markdown;charset=utf-8'));
            } else {
              downloadTextFile('resumen_feedback.md', md, 'text/markdown;charset=utf-8');
            }
          }}
          onOpenAiExport={() => setAiExportModalOpen(true)}
          onExpandAll={handleExpandAllComments}
          onCollapseAll={handleCollapseAllComments}
          exportAllAuthors={exportAllAuthors}
          onExportAllAuthorsChange={setExportAllAuthors}
        />
      </div>

      {/* Hidden input for manual multi-JSON import */}
      <input
        ref={importFilesInputRef}
        type="file"
        accept=".json,application/json"
        multiple
        className="hidden"
        onChange={handleImportJsonInput}
      />

      {/* Inline Selection Popover */}
      {selectionPopover && (
        <div
          className="selection-popover"
          style={{ top: selectionPopover.top, left: selectionPopover.left }}
          role="toolbar"
          aria-label="Acciones sobre texto seleccionado"
        >
          <button type="button" className="btn btn-sm" onClick={() => openFromSelection(false)}>
            💬 Comentar selección
          </button>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => openFromSelection(true)}>
            ✏️ Proponer cambio
          </button>
        </div>
      )}

      {/* Modals */}
      <AuthorModal
        open={authorModalOpen}
        initialAuthor={author}
        onSave={(val) => {
          setAuthor(val);
          setAuthorModalOpen(false);
          if (pendingAuthorCbRef.current) {
            const cb = pendingAuthorCbRef.current;
            pendingAuthorCbRef.current = null;
            cb(val);
          }
        }}
        onClose={() => {
          pendingAuthorCbRef.current = null;
          setAuthorModalOpen(false);
        }}
      />

      <IterationModal
        open={iterationModalOpen}
        project={activeProject}
        activeIteration={targetIteration}
        isSnapshotMode={workspace.isSnapshotMode}
        onClose={() => setIterationModalOpen(false)}
        onSaveMeta={handleSaveIterationMeta}
        onSelectIteration={handleSelectTargetIteration}
      />

      <ApprovalGateModal
        open={Boolean(approvalGateState)}
        iterationTitle={targetIteration ? targetIteration.meta.title : ''}
        blockers={approvalGateState ? approvalGateState.blockers : []}
        onClose={() => setApprovalGateState(null)}
        onReviewBlockers={() => {
          setApprovalGateState(null);
          setFilterStatus('has_blockers');
          setDrawerOpen(true);
          setCommentCategoryFilter('blocker');
          setOnlyPendingComments(true);
        }}
        onJumpToBlocker={(blocker) => {
          setApprovalGateState(null);
          const targetF = comparison ? comparison.files.find((f) => f.path === blocker.file) : null;
          const reloc = targetF ? CommentRelocator.relocateCommentForFile(blocker, targetF) : null;
          handleJumpToComment(blocker, reloc ? reloc.side : blocker.side, reloc ? reloc.lineNumber : blocker.lineNumber, reloc);
        }}
        onForceApprove={() => {
          if (!approvalGateState) return;
          const { iterId, meta } = approvalGateState;
          setApprovalGateState(null);
          commitIterationMeta(iterId, meta);
        }}
      />

      <ProjectSummaryModal
        open={Boolean(projectSummaryId)}
        project={workspace.projects.find((x) => x.id === projectSummaryId) || activeProject}
        includeNonMd={includeNonMd}
        isSnapshotMode={workspace.isSnapshotMode}
        onClose={() => setProjectSummaryId(null)}
        onSelectIteration={handleSelectTargetIteration}
        onEditProject={() => {
          const targetId = projectSummaryId || (activeProject && activeProject.id);
          setProjectSummaryId(null);
          if (targetId) setProjectMetaModal({ mode: 'edit', projectId: targetId });
        }}
        onNotify={showToast}
      />

      <ProjectMetaModal
        open={Boolean(projectMetaModal)}
        mode={projectMetaModal ? projectMetaModal.mode : 'edit'}
        initialProject={projectMetaModal && projectMetaModal.projectId
          ? workspace.projects.find((x) => x.id === projectMetaModal.projectId) || activeProject
          : activeProject}
        onClose={() => setProjectMetaModal(null)}
        onSubmit={handleProjectMetaSubmit}
      />

      <SnapshotModal
        open={snapshotModalOpen}
        defaultTitle={activeReportMeta.title}
        onClose={() => setSnapshotModalOpen(false)}
        onConfirm={handleConfirmSnapshot}
      />

      <ContentSearchModal
        open={searchModalOpen}
        files={comparison ? comparison.files : []}
        baselineOnly={baselineOnly}
        onClose={() => setSearchModalOpen(false)}
        onJumpToMatch={handleJumpToSearchMatch}
      />

      <StatusSummaryModal
        open={summaryModalOpen}
        summary={statusSummary}
        allComments={feedbackMgr.getComments()}
        isCommentResolved={(id) => feedbackMgr.isCommentResolved(id)}
        onClose={() => setSummaryModalOpen(false)}
        onSelectFile={(p) => {
          setSummaryModalOpen(false);
          setActivePath(p);
        }}
        onOpenAiExport={() => {
          setSummaryModalOpen(false);
          setAiExportModalOpen(true);
        }}
        onNotify={showToast}
      />

      <AiExportModal
        open={aiExportModalOpen}
        feedbackMgr={feedbackMgr}
        feedbackVersion={feedbackVersion}
        comparisonFiles={comparison ? comparison.files : []}
        activeFile={activeFile}
        reportMeta={activeReportMeta}
        onClose={() => setAiExportModalOpen(false)}
        onNotify={showToast}
      />

      <ImageLightboxModal
        image={lightboxImage}
        onClose={() => setLightboxImage(null)}
      />

      <AutoRefreshNotifications
        items={autoRefreshNotifs}
        onDismiss={dismissAutoRefreshNotif}
        onOpenComments={() => setDrawerOpen(true)}
      />
      <ToastStack toasts={toasts} />
    </div>
  );
}
