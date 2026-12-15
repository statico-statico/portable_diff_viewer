  /* ========================================================================
   * 6. BROWSER UI APPLICATION
   * ======================================================================== */
  function initApp() {
    var $ = function (id) { return document.getElementById(id); };
    var safeStorage = null;
    try { safeStorage = window.localStorage; } catch (e) { safeStorage = null; }

    var authorInit = FeedbackManager.resolveInitialAuthor(window.location, safeStorage);
    var feedbackMgr = FeedbackManager.createManager({
      initialAuthor: authorInit.author,
      storage: safeStorage
    });

    var appState = {
      beforeMap: null,
      afterMap: null,
      beforeAssets: Object.create(null),
      afterAssets: Object.create(null),
      sharedAssets: Object.create(null),
      beforeLabel: 'antes',
      afterLabel: 'despues',
      rootName: '',
      rootDirHandle: null,
      comparison: null,
      activePath: null,
      viewMode: 'visual', // 'visual' | 'split' | 'unified'
      visualMode: 'diff', // 'diff' | 'clean'
      loadMode: 'bundle', // 'bundle' | 'draft' | 'two-files'
      tocCollapsed: false,
      fullContext: true,
      ignoreWhitespace: false,
      includeNonMd: false,
      filterStatus: 'changed',
      searchQuery: '',
      onlyMyComments: false,
      onlyPendingComments: false,
      expandedHunks: new Set(),
      expandedThreads: new Set(),
      openComposer: null, // { scope, side, lineNumber, blockIndex, excerpt }
      editingCommentId: null,
      replyingToId: null,
      reportMeta: null,
      isSnapshotMode: false,
      manualBeforeMap: null,
      manualAfterMap: null,
      manualBeforeAssets: Object.create(null),
      manualAfterAssets: Object.create(null),
      manualBeforeLabel: 'antes',
      manualAfterLabel: 'despues',
      manualFeedbackEntries: [],
      twoFileBefore: null,
      twoFileAfter: null,
      activeChangeIndex: -1,
      activeCommentAnchorIndex: -1
    };

    function getCommentsForComparisonFile(file, extraOpts) {
      if (!file) return [];
      var o = Object.assign({}, extraOpts || {}, { file: file.path });
      var list = feedbackMgr.getComments(o);
      if (file.oldPath && file.oldPath !== file.path) {
        var oldList = feedbackMgr.getComments(Object.assign({}, extraOpts || {}, { file: file.oldPath }));
        var seen = Object.create(null);
        for (var i = 0; i < list.length; i++) seen[list[i].id] = true;
        for (var j = 0; j < oldList.length; j++) {
          if (!seen[oldList[j].id]) list.push(oldList[j]);
        }
      }
      return list;
    }

    function syncAutoRefreshUI(st) {
      var ctrlEl = $('auto-refresh-control');
      var chkEl = $('chk-auto-refresh');
      var secEl = $('input-auto-refresh-sec');
      if (!ctrlEl || !chkEl || !secEl || !st) return;

      if (appState.isSnapshotMode) {
        ctrlEl.classList.add('hidden');
        return;
      }
      ctrlEl.classList.remove('hidden');

      chkEl.checked = Boolean(st.enabled);
      if (document.activeElement !== secEl) {
        secEl.value = String(st.intervalSec);
      }

      var hasDir = Boolean(appState.rootDirHandle);
      ctrlEl.classList.toggle('is-unavailable', !hasDir);
      ctrlEl.classList.toggle('is-active', Boolean(st.running && hasDir));
      chkEl.disabled = !hasDir;
      secEl.disabled = !hasDir;

      if (!hasDir) {
        ctrlEl.title = 'Requiere abrir la carpeta con acceso directo (Edge/Chrome) para refrescar automáticamente desde feedback/.';
      } else if (st.paused && st.enabled) {
        ctrlEl.title = 'Refresco automático en pausa (pestaña en segundo plano) · cada ' + st.intervalSec + ' s';
      } else if (st.running) {
        ctrlEl.title = 'Refresco automático activo cada ' + st.intervalSec + ' s';
      } else {
        ctrlEl.title = 'Refresco automático desactivado (intervalo configurado: ' + st.intervalSec + ' s)';
      }
    }

    var autoRefreshCtrl = AutoRefreshController.create({
      storage: safeStorage,
      canRun: function () {
        var ws = $('workspace-view');
        return Boolean(appState.rootDirHandle && !appState.isSnapshotMode && ws && !ws.classList.contains('hidden'));
      },
      onTick: function () {
        return refreshFeedbackFromDisk({ isAuto: true, silentIfNoChanges: true });
      },
      onStateChange: syncAutoRefreshUI
    });

    // Theme handling
    var savedTheme = safeStorage ? safeStorage.getItem('comparador_theme') : null;
    if (savedTheme === 'dark') {
      document.documentElement.setAttribute('data-theme', 'dark');
    }

    function toggleTheme() {
      var cur = document.documentElement.getAttribute('data-theme');
      var next = cur === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      if (safeStorage) {
        try { safeStorage.setItem('comparador_theme', next); } catch (e) {}
      }
    }

    function showToast(msg) {
      var box = $('toast-container');
      var el = document.createElement('div');
      el.className = 'toast';
      el.textContent = msg;
      box.appendChild(el);
      setTimeout(function () {
        if (el.parentNode) el.parentNode.removeChild(el);
      }, 3600);
    }

    function showAutoRefreshNotification(optsNotif) {
      var o = optsNotif || {};
      var box = $('auto-refresh-notifications');
      if (!box) return;
      while (box.children.length >= 3) {
        box.removeChild(box.firstElementChild);
      }

      var card = document.createElement('div');
      var variantCls = o.variant === 'update' ? ' is-update' : (o.variant === 'warning' ? ' is-warning' : '');
      card.className = 'ar-notif-card' + variantCls;

      var nowStr = new Date().toTimeString().slice(0, 8);
      var head = document.createElement('div');
      head.className = 'ar-notif-head';

      var titleSpan = document.createElement('span');
      titleSpan.className = 'ar-notif-title';
      titleSpan.textContent = o.title || 'Auto-refresco';

      var rightWrap = document.createElement('span');
      rightWrap.style.display = 'inline-flex';
      rightWrap.style.alignItems = 'center';
      rightWrap.style.gap = '6px';

      var timeSpan = document.createElement('span');
      timeSpan.className = 'ar-notif-time';
      timeSpan.textContent = nowStr;

      var closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ar-notif-close';
      closeBtn.title = 'Cerrar';
      closeBtn.textContent = '✕';

      rightWrap.appendChild(timeSpan);
      rightWrap.appendChild(closeBtn);
      head.appendChild(titleSpan);
      head.appendChild(rightWrap);
      card.appendChild(head);

      var body = document.createElement('div');
      body.className = 'ar-notif-body';
      body.textContent = o.message || '';
      card.appendChild(body);

      function removeCard() {
        if (timer) { clearTimeout(timer); timer = null; }
        if (card.parentNode) card.parentNode.removeChild(card);
      }

      if (o.showCommentsAction || (o.actionLabel && typeof o.onAction === 'function')) {
        var act = document.createElement('div');
        act.className = 'ar-notif-actions';
        if (o.actionLabel && typeof o.onAction === 'function') {
          var customBtn = document.createElement('button');
          customBtn.type = 'button';
          customBtn.className = 'btn btn-sm btn-primary';
          customBtn.textContent = o.actionLabel;
          customBtn.addEventListener('click', function () {
            removeCard();
            o.onAction();
          });
          act.appendChild(customBtn);
        }
        if (o.showCommentsAction) {
          var openBtn = document.createElement('button');
          openBtn.type = 'button';
          openBtn.className = 'btn btn-sm';
          openBtn.textContent = '💬 Ver comentarios';
          openBtn.addEventListener('click', function () {
            $('comments-drawer').classList.remove('hidden');
            renderDrawerComments();
            removeCard();
          });
          act.appendChild(openBtn);
        }
        card.appendChild(act);
      }

      closeBtn.addEventListener('click', removeCard);

      var duration = typeof o.durationMs === 'number' ? o.durationMs : 5500;
      var timer = setTimeout(removeCard, duration);
      card.addEventListener('mouseenter', function () {
        if (timer) { clearTimeout(timer); timer = null; }
      });
      card.addEventListener('mouseleave', function () {
        if (!timer) timer = setTimeout(removeCard, 2500);
      });

      box.appendChild(card);
    }

    function downloadTextFile(filename, content, mime) {
      var blob = new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
    }

    // Warn before closing tab/reloading if unsaved feedback exists
    window.addEventListener('beforeunload', function (e) {
      if (feedbackMgr.isDirty()) {
        e.preventDefault();
        e.returnValue = '';
      }
    });

    function syncAuthorUI() {
      var name = feedbackMgr.getAuthor();
      $('landing-author-input').value = name;
      $('topbar-author-name').textContent = name || 'Definir nombre';
    }

    function syncDirtyUI() {
      var ind = $('dirty-indicator');
      var badge = $('total-comments-badge');
      var rootList = feedbackMgr.getComments({ onlyRoot: true });
      var openList = feedbackMgr.getComments({ onlyRoot: true, resolution: 'open' });
      badge.textContent = openList.length === rootList.length
        ? String(rootList.length)
        : (openList.length + '/' + rootList.length);

      if (!appState.comparison) {
        ind.classList.add('hidden');
        return;
      }
      ind.classList.remove('hidden');
      if (feedbackMgr.isDirty()) {
        ind.className = 'pill pill-dirty';
        ind.textContent = '● Sin guardar (' + feedbackMgr.getDirtyCount() + ')';
        $('btn-save-feedback').className = 'btn btn-sm btn-warning';
      } else {
        ind.className = 'pill pill-saved';
        ind.textContent = '✓ Guardado';
        $('btn-save-feedback').className = 'btn btn-sm btn-success';
      }
    }

    function ensureAuthorName(onReady) {
      if (feedbackMgr.getAuthor()) {
        onReady(feedbackMgr.getAuthor());
        return;
      }
      openAuthorModal(onReady);
    }

    var pendingAuthorCallback = null;
    function openAuthorModal(cb) {
      pendingAuthorCallback = cb || null;
      $('modal-author-input').value = feedbackMgr.getAuthor();
      $('modal-author').classList.remove('hidden');
      setTimeout(function () { $('modal-author-input').focus(); }, 30);
    }

    function recomputeAndRender(keepActivePath) {
      appState.comparison = FolderLoader.computeComparison(appState.beforeMap, appState.afterMap, {
        includeNonMd: appState.includeNonMd,
        ignoreWhitespace: appState.ignoreWhitespace
      });

      var stats = appState.comparison.stats;
      $('global-stats').textContent =
        stats.changedFiles + ' con cambios · +' + stats.totalAdditions + ' -' + stats.totalDeletions;
      $('global-stats').className = stats.changedFiles > 0 ? 'pill pill-mod' : 'pill pill-eq';

      var filtered = getFilteredFiles();
      if (!keepActivePath || !appState.comparison.files.some(function (f) { return f.path === appState.activePath; })) {
        appState.activePath = filtered.length > 0
          ? filtered[0].path
          : (appState.comparison.files[0] ? appState.comparison.files[0].path : null);
      }
      appState.activeChangeIndex = -1;
      appState.activeCommentAnchorIndex = -1;

      renderSidebar();
      renderActiveFile();
      renderDrawerComments();
      syncDirtyUI();
    }

    function activateLoadedData(bundle, dirHandle) {
      appState.rootDirHandle = dirHandle || null;
      appState.loadMode = bundle.mode || 'bundle';
      appState.rootName = bundle.rootName;
      appState.beforeMap = bundle.beforeMap;
      appState.afterMap = bundle.afterMap;
      appState.beforeAssets = bundle.beforeAssets || Object.create(null);
      appState.afterAssets = bundle.afterAssets || Object.create(null);
      appState.sharedAssets = bundle.sharedAssets || Object.create(null);
      appState.beforeLabel = bundle.beforeLabel;
      appState.afterLabel = bundle.afterLabel;
      appState.isSnapshotMode = false;
      appState.reportMeta = { title: bundle.rootName || 'Revisión de cambios' };
      appState.expandedHunks.clear();
      appState.expandedThreads.clear();
      appState.openComposer = null;

      feedbackMgr.setStorageKey(FeedbackManager.computeScopeKey(bundle.rootName, bundle.beforeMap, bundle.afterMap));
      feedbackMgr.clearAll();
      if (bundle.feedbackJsonEntries && bundle.feedbackJsonEntries.length > 0) {
        var payloads = bundle.feedbackJsonEntries.map(function (it) {
          return { filename: it.filename, data: it.rawText };
        });
        var res = feedbackMgr.importFeedbackPayloads(payloads);
        if (res.importedFiles > 0) {
          showToast('Cargados ' + res.importedFiles + ' ficheros de feedback (' + res.addedComments + ' comentarios).');
        }
      }

      $('landing-view').classList.add('hidden');
      $('workspace-view').classList.remove('hidden');
      $('snapshot-banner').classList.add('hidden');
      $('draft-mode-pill').classList.toggle('hidden', appState.loadMode !== 'draft');
      $('topbar-title').textContent = bundle.rootName || 'Comparador Markdown';
      $('btn-reload-feedback').classList.toggle('hidden', !appState.rootDirHandle);

      recomputeAndRender(false);
      var arState = autoRefreshCtrl.sync(true);
      if (appState.rootDirHandle && arState && arState.running) {
        showAutoRefreshNotification({
          variant: 'info',
          title: '🔄 Auto-refresco activo',
          message: 'Comprobando novedades en feedback/ cada ' + arState.intervalSec + ' s.',
          durationMs: 4500
        });
      }
      return true;
    }

    function loadBundleEntries(entries, dirHandle) {
      var bundle = FolderLoader.classifyFlexibleEntries(entries);
      if (!bundle.hasBeforeFolder && !bundle.hasAfterFolder) {
        showToast('No se encontraron documentos compatibles ni subcarpetas "antes/" / "despues/".');
        return false;
      }
      if (bundle.mode === 'draft') {
        showToast('Modo borrador v1 activo (' + Object.keys(bundle.afterMap).length + ' archivo/s).');
      }
      return activateLoadedData(bundle, dirHandle);
    }

    // Handle single folder selection
    async function pickReviewFolder() {
      var typedAuthor = $('landing-author-input').value.trim();
      if (typedAuthor) feedbackMgr.setAuthor(typedAuthor);

      if (typeof window.showDirectoryPicker === 'function') {
        var handle = null;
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
            var entries = await FolderLoader.readFromDirectoryHandle(handle, '');
            loadBundleEntries(entries, handle);
            return;
          } catch (e) {
            showToast('No se pudo leer la carpeta seleccionada: ' + e.message);
            return;
          }
        }
      }
      // Fallback to <input webkitdirectory>
      $('input-bundle-dir').value = '';
      $('input-bundle-dir').click();
    }

    async function handleDropItems(dataTransfer) {
      var typedAuthor = $('landing-author-input').value.trim();
      if (typedAuthor) feedbackMgr.setAuthor(typedAuthor);

      var items = dataTransfer.items;
      if (items && items.length > 0) {
        // Try FileSystemHandle first so we get write access to feedback/ if allowed
        var firstItem = items[0];
        if (typeof firstItem.getAsFileSystemHandle === 'function') {
          try {
            var handle = await firstItem.getAsFileSystemHandle();
            if (handle && handle.kind === 'directory') {
              var entries = await FolderLoader.readFromDirectoryHandle(handle, '');
              loadBundleEntries(entries, handle);
              return;
            }
          } catch (e) { /* Fall through to webkitGetAsEntry */ }
        }
        if (typeof firstItem.webkitGetAsEntry === 'function') {
          var allEntries = [];
          for (var i = 0; i < items.length; i++) {
            var entry = items[i].webkitGetAsEntry();
            if (entry) {
              var sub = await FolderLoader.readFromWebkitEntry(entry, '');
              for (var j = 0; j < sub.length; j++) allEntries.push(sub[j]);
            }
          }
          if (allEntries.length > 0) {
            loadBundleEntries(allEntries, null);
            return;
          }
        }
      }
      if (dataTransfer.files && dataTransfer.files.length > 0) {
        if (dataTransfer.files.length === 2 && !dataTransfer.files[0].webkitRelativePath && !dataTransfer.files[1].webkitRelativePath) {
          var fA = dataTransfer.files[0];
          var fB = dataTransfer.files[1];
          if (FolderLoader.isSupportedTextFile(fA.name) && FolderLoader.isSupportedTextFile(fB.name)) {
            var txtA = await fA.text();
            var txtB = await fB.text();
            activateLoadedData(FolderLoader.buildPairFromTwoFiles({ name: fA.name, text: txtA }, { name: fB.name, text: txtB }), null);
            return;
          }
        }
        var fEntries = await FolderLoader.readFromFileList(dataTransfer.files, false);
        loadBundleEntries(fEntries, null);
      }
    }

    function getFilteredFiles() {
      if (!appState.comparison) return [];
      var q = appState.searchQuery.trim().toLowerCase();
      return appState.comparison.files.filter(function (f) {
        var matchesQ = !q || f.path.toLowerCase().indexOf(q) !== -1 || (f.oldPath && f.oldPath.toLowerCase().indexOf(q) !== -1);
        if (!matchesQ) return false;
        if (appState.filterStatus === 'changed') return f.status !== 'unchanged';
        if (appState.filterStatus === 'modified') return f.status === 'modified' || f.status === 'renamed';
        if (appState.filterStatus === 'added') return f.status === 'added';
        if (appState.filterStatus === 'deleted') return f.status === 'deleted';
        if (appState.filterStatus === 'has_comments') return getCommentsForComparisonFile(f, { onlyRoot: true }).length > 0;
        if (appState.filterStatus === 'has_blockers') {
          return getCommentsForComparisonFile(f, { onlyRoot: true, resolution: 'open' }).some(function (c) { return c.category === 'blocker'; });
        }
        return true;
      });
    }

    function renderSidebar() {
      var list = getFilteredFiles();
      var treeEl = $('file-tree');
      treeEl.innerHTML = '';

      var allFiles = appState.comparison ? appState.comparison.files : [];
      var reviewedCount = 0;
      for (var r = 0; r < allFiles.length; r++) {
        if (feedbackMgr.isReviewed(allFiles[r].path)) reviewedCount++;
      }
      $('review-progress-text').textContent = reviewedCount + ' / ' + allFiles.length;
      var pct = allFiles.length ? Math.round((reviewedCount / allFiles.length) * 100) : 0;
      $('review-progress-fill').style.width = pct + '%';

      if (list.length === 0) {
        treeEl.innerHTML = '<div class="empty-state" style="padding:24px 10px;">No hay archivos con este filtro.</div>';
        return;
      }

      var lastFolder = null;
      for (var i = 0; i < list.length; i++) {
        var file = list[i];
        var slashIdx = file.path.lastIndexOf('/');
        var folder = slashIdx !== -1 ? file.path.slice(0, slashIdx) : '';
        var baseName = slashIdx !== -1 ? file.path.slice(slashIdx + 1) : file.path;

        if (folder !== lastFolder) {
          lastFolder = folder;
          if (folder) {
            var fld = document.createElement('div');
            fld.className = 'tree-folder-label';
            fld.textContent = '📁 ' + folder;
            treeEl.appendChild(fld);
          }
        }

        var item = document.createElement('div');
        item.className = 'file-item' + (file.path === appState.activePath ? ' active' : '');
        item.dataset.path = file.path;

        var badge = document.createElement('span');
        var stMap = { modified: ['M', 'status-M'], renamed: ['R', 'status-R'], added: ['A', 'status-A'], deleted: ['D', 'status-D'], unchanged: ['=', 'status-U'] };
        var stInfo = stMap[file.status] || stMap.unchanged;
        badge.className = 'status-badge ' + stInfo[1];
        badge.textContent = stInfo[0];

        var revChk = document.createElement('input');
        revChk.type = 'checkbox';
        revChk.checked = feedbackMgr.isReviewed(file.path);
        revChk.title = 'Marcar como revisado';
        revChk.addEventListener('click', (function (p) {
          return function (ev) {
            ev.stopPropagation();
            feedbackMgr.toggleReviewed(p, ev.target.checked);
            if (appState.activePath === p) $('chk-file-reviewed').checked = ev.target.checked;
            renderSidebar();
            syncDirtyUI();
          };
        })(file.path));

        var nameSpan = document.createElement('span');
        nameSpan.className = 'file-name';
        nameSpan.textContent = file.status === 'renamed' && file.oldPath ? (baseName + ' ⇄') : baseName;
        nameSpan.title = file.status === 'renamed' && file.oldPath ? (file.oldPath + ' → ' + file.path) : file.path;

        var metrics = document.createElement('span');
        metrics.className = 'file-metrics';
        if (file.additions > 0) {
          var sAdd = document.createElement('span');
          sAdd.className = 'c-add';
          sAdd.textContent = '+' + file.additions;
          metrics.appendChild(sAdd);
        }
        if (file.deletions > 0) {
          var sDel = document.createElement('span');
          sDel.className = 'c-del';
          sDel.textContent = '-' + file.deletions;
          metrics.appendChild(sDel);
        }
        var fileCommentsForBadge = getCommentsForComparisonFile(file, { onlyRoot: true });
        var cCount = fileCommentsForBadge.length;
        if (cCount > 0) {
          var openFileComments = fileCommentsForBadge.filter(function (c) { return !feedbackMgr.isCommentResolved(c.id); });
          var hasBlocker = openFileComments.some(function (c) { return c.category === 'blocker'; });
          var allRes = openFileComments.length === 0;
          var cBadge = document.createElement('span');
          cBadge.className = 'comment-count-badge' + (hasBlocker ? ' has-blocker' : '');
          cBadge.textContent = allRes ? ('✓ ' + cCount) : ((hasBlocker ? '🔴 ' : '💬 ') + openFileComments.length);
          metrics.appendChild(cBadge);
        }

        item.appendChild(badge);
        item.appendChild(revChk);
        item.appendChild(nameSpan);
        item.appendChild(metrics);
        item.addEventListener('click', (function (p) {
          return function () {
            appState.activePath = p;
            appState.openComposer = null;
            appState.activeChangeIndex = -1;
      appState.activeCommentAnchorIndex = -1;
            renderSidebar();
            renderActiveFile();
          };
        })(file.path));

        treeEl.appendChild(item);
      }
    }

    function renderWordParts(parts, isAdd) {
      var cls = isAdd ? 'wd-add' : 'wd-del';
      return parts.map(function (pt) {
        var esc = MarkdownVisualDiff.escapeHtml(pt.text);
        return pt.changed ? '<mark class="' + cls + '">' + esc + '</mark>' : esc;
      }).join('');
    }

    function renderCommentCard(comment, relocInfo) {
      var catInfo = FeedbackManager.CATEGORIES[comment.category] || FeedbackManager.CATEGORIES.suggestion;
      var resInfo = feedbackMgr.getCommentResolution(comment.id);
      var isResolved = resInfo.status === 'resolved';
      var card = document.createElement('div');
      var isAiOrigin = comment.origin === 'ai';
      card.className = 'comment-card' + (isResolved ? ' is-resolved' : '') + (isAiOrigin ? ' is-ai' : '');

      var head = document.createElement('div');
      head.className = 'comment-head';

      var meta = document.createElement('div');
      meta.className = 'comment-meta';
      var catSpan = document.createElement('span');
      catSpan.className = 'cat-badge ' + catInfo.cls;
      catSpan.textContent = catInfo.label;

      var authStrong = document.createElement('strong');
      authStrong.textContent = comment.author;

      var dateSpan = document.createElement('span');
      dateSpan.style.color = 'var(--text-subtle)';
      dateSpan.textContent = comment.lineNumber ? 'Línea ' + comment.lineNumber : 'Archivo';

      meta.appendChild(catSpan);
      if (isAiOrigin) {
        var aiBadge = document.createElement('span');
        aiBadge.className = 'origin-badge is-ai';
        aiBadge.textContent = '🤖 IA';
        meta.appendChild(aiBadge);
      }
      if (comment.round) {
        var roundBadge = document.createElement('span');
        roundBadge.className = 'round-badge';
        roundBadge.textContent = 'Ronda ' + comment.round;
        meta.appendChild(roundBadge);
      }
      meta.appendChild(authStrong);
      meta.appendChild(dateSpan);

      if (isResolved) {
        var resBadge = document.createElement('span');
        resBadge.className = 'resolved-badge';
        resBadge.textContent = '✓ Resuelto' + (resInfo.by ? ' (' + resInfo.by + ')' : '');
        meta.appendChild(resBadge);
      }

      if (relocInfo && relocInfo.status && relocInfo.status !== 'exact' && relocInfo.note) {
        var relBadge = document.createElement('span');
        relBadge.className = 'relocation-badge';
        relBadge.textContent = (relocInfo.status === 'outdated' ? '⚠ ' : '↻ ') + relocInfo.note;
        meta.appendChild(relBadge);
      }

      var actions = document.createElement('div');
      actions.style.display = 'flex';
      actions.style.gap = '4px';
      actions.style.flexWrap = 'wrap';

      var resolveBtn = document.createElement('button');
      resolveBtn.type = 'button';
      resolveBtn.className = 'btn btn-sm';
      resolveBtn.textContent = isResolved ? '↺ Reabrir' : '✓ Resolver';
      resolveBtn.addEventListener('click', function () {
        ensureAuthorName(function () {
          feedbackMgr.setCommentResolution(comment.id, isResolved ? 'open' : 'resolved');
          renderSidebar();
          renderActiveFilePreservingScroll();
          renderDrawerComments();
          syncDirtyUI();
        });
      });

      var replyBtn = document.createElement('button');
      replyBtn.type = 'button';
      replyBtn.className = 'btn btn-sm';
      replyBtn.textContent = '↩ Responder';
      replyBtn.addEventListener('click', function () {
        ensureAuthorName(function () {
          appState.replyingToId = appState.replyingToId === comment.id ? null : comment.id;
          renderActiveFilePreservingScroll();
        });
      });

      var editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn btn-sm';
      editBtn.textContent = 'Editar';
      editBtn.addEventListener('click', function () {
        appState.editingCommentId = comment.id;
        renderActiveFilePreservingScroll();
      });

      var delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-sm';
      delBtn.textContent = 'Eliminar';
      delBtn.addEventListener('click', function () {
        feedbackMgr.deleteComment(comment.id);
        renderSidebar();
        renderActiveFilePreservingScroll();
        renderDrawerComments();
        syncDirtyUI();
      });

      actions.appendChild(resolveBtn);
      actions.appendChild(replyBtn);
      actions.appendChild(editBtn);
      actions.appendChild(delBtn);
      head.appendChild(meta);
      head.appendChild(actions);
      card.appendChild(head);

      if ((relocInfo && relocInfo.status !== 'exact' && comment.excerpt) || (comment.anchor && comment.anchor.quote && comment.anchor.quote.exact)) {
        var quoteEl = document.createElement('div');
        quoteEl.className = 'comment-quote';
        if (comment.anchor && comment.anchor.quote && comment.anchor.quote.exact) {
          quoteEl.title = comment.anchor.quote.exact;
          quoteEl.textContent = 'Selección: "' + comment.anchor.quote.exact + '"';
        } else {
          quoteEl.title = comment.excerpt;
          quoteEl.textContent = 'Original: "' + comment.excerpt + '"';
        }
        card.appendChild(quoteEl);
      }

      if (appState.editingCommentId === comment.id) {
        var edWrap = document.createElement('div');
        edWrap.className = 'comment-composer';
        var ta = document.createElement('textarea');
        ta.value = comment.text;
        var edOrig = (comment.suggestion && comment.suggestion.originalText) ||
          (comment.anchor && comment.anchor.quote && comment.anchor.quote.exact) ||
          comment.excerpt || '';
        var edSug = createSuggestionEditorUI({
          enabled: Boolean(comment.suggestion && comment.suggestion.proposedText),
          originalText: edOrig,
          proposedText: comment.suggestion ? comment.suggestion.proposedText : edOrig
        });

        var bar = document.createElement('div');
        bar.className = 'comment-composer-bar';

        var leftControls = document.createElement('div');
        leftControls.style.display = 'flex';
        leftControls.style.gap = '6px';
        leftControls.style.flexWrap = 'wrap';
        var sel = createCategorySelect(comment.category);
        leftControls.appendChild(sel);
        leftControls.appendChild(edSug.toggleBtn);

        var btns = document.createElement('div');
        btns.style.display = 'flex';
        btns.style.gap = '6px';

        var cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'btn btn-sm';
        cancelBtn.textContent = 'Cancelar';
        cancelBtn.addEventListener('click', function () {
          appState.editingCommentId = null;
          renderActiveFilePreservingScroll();
        });

        var saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className = 'btn btn-sm btn-primary';
        saveBtn.textContent = 'Guardar';
        saveBtn.addEventListener('click', function () {
          var nextSug = edSug.getSuggestion();
          if (!ta.value.trim() && !nextSug) return;
          feedbackMgr.updateComment(comment.id, {
            text: ta.value.trim() || 'Propuesta de cambio:',
            category: sel.value,
            suggestion: nextSug
          });
          appState.editingCommentId = null;
          renderActiveFilePreservingScroll();
          renderDrawerComments();
          syncDirtyUI();
        });

        btns.appendChild(cancelBtn);
        btns.appendChild(saveBtn);
        bar.appendChild(leftControls);
        bar.appendChild(btns);
        edWrap.appendChild(ta);
        edWrap.appendChild(edSug.wrap);
        edWrap.appendChild(bar);
        card.appendChild(edWrap);
      } else {
        var body = document.createElement('div');
        body.className = 'comment-body';
        body.textContent = comment.text;
        card.appendChild(body);
        if (comment.suggestion && comment.suggestion.proposedText) {
          card.appendChild(renderSuggestionBox(comment.suggestion));
        }
      }

      // Nested replies
      var replies = feedbackMgr.getReplies(comment.id);
      if (!isResolved && replies.length > 0 && replies[replies.length - 1].origin === 'ai') {
        var aiBanner = document.createElement('div');
        aiBanner.className = 'ai-pending-banner';
        aiBanner.textContent = '🤖 Respondido por IA — verifica el cambio y marca ✓ Resuelto';
        card.appendChild(aiBanner);
      }
      if (replies.length > 0 || appState.replyingToId === comment.id) {
        var repWrap = document.createElement('div');
        repWrap.className = 'comment-replies';
        replies.forEach(function (rp) {
          var rpIsAi = rp.origin === 'ai';
          var rc = document.createElement('div');
          rc.className = 'reply-card' + (rpIsAi ? ' is-ai' : '');
          var aiTag = rpIsAi ? ' <span class="origin-badge is-ai">🤖 IA</span>' : '';
          var rndTag = rp.round ? ' <span class="round-badge">Ronda ' + rp.round + '</span>' : '';
          rc.innerHTML =
            '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:2px;">' +
              '<span><strong>' + MarkdownVisualDiff.escapeHtml(rp.author) + '</strong>' + aiTag + rndTag + ' <span style="font-size:11px;color:var(--text-subtle);">respondió</span></span>' +
              '<button type="button" class="btn btn-sm" style="padding:1px 6px;font-size:11px;">Eliminar</button>' +
            '</div>' +
            '<div style="white-space:pre-wrap;">' + MarkdownVisualDiff.escapeHtml(rp.text) + '</div>';
          rc.querySelector('button').addEventListener('click', function () {
            feedbackMgr.deleteComment(rp.id);
            renderActiveFilePreservingScroll();
            renderDrawerComments();
            syncDirtyUI();
          });
          repWrap.appendChild(rc);
        });

        if (appState.replyingToId === comment.id) {
          var rBox = document.createElement('div');
          rBox.className = 'comment-composer';
          var rTa = document.createElement('textarea');
          rTa.style.minHeight = '48px';
          rTa.placeholder = 'Responder a ' + comment.author + ' (ej: "En la próxima edición aplicaremos...")';
          var rBar = document.createElement('div');
          rBar.style.display = 'flex';
          rBar.style.justifyContent = 'flex-end';
          rBar.style.gap = '6px';
          var rCancel = document.createElement('button');
          rCancel.type = 'button';
          rCancel.className = 'btn btn-sm';
          rCancel.textContent = 'Cancelar';
          rCancel.addEventListener('click', function () {
            appState.replyingToId = null;
            renderActiveFilePreservingScroll();
          });
          var rSend = document.createElement('button');
          rSend.type = 'button';
          rSend.className = 'btn btn-sm btn-primary';
          rSend.textContent = 'Enviar respuesta';
          rSend.addEventListener('click', function () {
            var txt = rTa.value.trim();
            if (!txt) return;
            ensureAuthorName(function (authorName) {
              feedbackMgr.addReply(comment.id, { author: authorName, text: txt });
              appState.replyingToId = null;
              renderActiveFilePreservingScroll();
              renderDrawerComments();
              syncDirtyUI();
            });
          });
          rBar.appendChild(rCancel);
          rBar.appendChild(rSend);
          rBox.appendChild(rTa);
          rBox.appendChild(rBar);
          repWrap.appendChild(rBox);
          setTimeout(function () { rTa.focus(); }, 20);
        }

        card.appendChild(repWrap);
      }

      return card;
    }

    function createSuggestionEditorUI(optsSug) {
      var sugOn = Boolean(optsSug && optsSug.enabled);
      var origText = String((optsSug && optsSug.originalText) || '');
      var wrap = document.createElement('div');
      wrap.className = 'composer-suggestion-wrap' + (sugOn ? '' : ' hidden');

      var hdr = document.createElement('div');
      hdr.className = 'composer-suggestion-label';
      hdr.innerHTML = '<span>✏️ Cambio propuesto sobre: <code>' +
        MarkdownVisualDiff.escapeHtml(origText ? (origText.slice(0, 70) + (origText.length > 70 ? '…' : '')) : '(texto nuevo)') + '</code></span>';

      var propTa = document.createElement('textarea');
      propTa.style.minHeight = '52px';
      propTa.placeholder = 'Escribe aquí la redacción exacta propuesta...';
      propTa.value = String(optsSug && optsSug.proposedText != null ? optsSug.proposedText : origText);

      var prev = document.createElement('div');
      prev.className = 'composer-suggestion-preview';

      function updatePrev() {
        if (!propTa.value.trim()) {
          prev.innerHTML = '<span style="color:var(--text-subtle);">Escribe la nueva redacción para previsualizar el cambio.</span>';
          return;
        }
        prev.innerHTML = MarkdownVisualDiff.renderInlineWordDiff(origText, propTa.value).html;
      }
      propTa.addEventListener('input', updatePrev);
      updatePrev();

      wrap.appendChild(hdr);
      wrap.appendChild(propTa);
      wrap.appendChild(prev);

      var toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'btn btn-sm' + (sugOn ? ' btn-primary' : '');
      toggleBtn.textContent = '✏️ Proponer cambio';
      toggleBtn.addEventListener('click', function () {
        sugOn = !sugOn;
        toggleBtn.className = 'btn btn-sm' + (sugOn ? ' btn-primary' : '');
        wrap.classList.toggle('hidden', !sugOn);
        if (sugOn) setTimeout(function () { propTa.focus(); }, 10);
      });

      return {
        toggleBtn: toggleBtn,
        wrap: wrap,
        getSuggestion: function () {
          if (!sugOn || !propTa.value.trim()) return null;
          return { originalText: origText, proposedText: propTa.value.trim() };
        },
        focusInput: function () { propTa.focus(); }
      };
    }

    function renderSuggestionBox(suggestion) {
      var box = document.createElement('div');
      box.className = 'comment-suggestion-box';
      var hdr = document.createElement('div');
      hdr.className = 'suggestion-header';
      hdr.innerHTML = '<span>✏️ Cambio propuesto</span>';

      var copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn btn-sm';
      copyBtn.style.padding = '1px 6px';
      copyBtn.style.fontSize = '11px';
      copyBtn.textContent = '📋 Copiar propuesta';
      copyBtn.addEventListener('click', function () {
        var txt = suggestion.proposedText || '';
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(txt).then(function () {
            showToast('Propuesta de cambio copiada al portapapeles.');
          }).catch(function () {
            showToast('No se pudo copiar al portapapeles.');
          });
        } else {
          showToast('Portapapeles no disponible en este navegador.');
        }
      });
      hdr.appendChild(copyBtn);

      var diffEl = document.createElement('div');
      diffEl.className = 'suggestion-diff-body';
      diffEl.innerHTML = MarkdownVisualDiff.renderInlineWordDiff(suggestion.originalText || '', suggestion.proposedText || '').html;

      box.appendChild(hdr);
      box.appendChild(diffEl);
      return box;
    }

    function createCategorySelect(initial) {
      var sel = document.createElement('select');
      sel.style.padding = '4px 8px';
      sel.style.borderRadius = '6px';
      sel.style.border = '1px solid var(--border)';
      sel.style.background = 'var(--surface)';
      Object.keys(FeedbackManager.CATEGORIES).forEach(function (key) {
        var opt = document.createElement('option');
        opt.value = key;
        opt.textContent = FeedbackManager.CATEGORIES[key].label;
        if (key === initial) opt.selected = true;
        sel.appendChild(opt);
      });
      return sel;
    }

    function renderCommentComposer(target) {
      var box = document.createElement('div');
      box.className = 'comment-composer';

      var activeF = appState.comparison && appState.comparison.files.find(function (f) { return f.path === appState.activePath; });
      var lineRawText = '';
      if (activeF && target.lineNumber) {
        var sideTxt = target.side === 'before' ? activeF.oldText : activeF.newText;
        var sideLines = DiffEngine.normalizeLineEndings(sideTxt).split('\n');
        if (target.lineNumber >= 1 && target.lineNumber <= sideLines.length) {
          lineRawText = sideLines[target.lineNumber - 1];
        }
      }
      var origForSuggestion = target.selectedText || lineRawText || target.excerpt || '';

      if (target.quote && target.quote.exact) {
        var qHint = document.createElement('div');
        qHint.className = 'comment-quote';
        qHint.style.marginTop = '0';
        qHint.textContent = 'Sobre selección: "' + target.quote.exact + '"';
        box.appendChild(qHint);
      }

      var ta = document.createElement('textarea');
      ta.placeholder = target.initialSuggestMode
        ? 'Motivo breve de tu propuesta (opcional si completas el cambio propuesto)...'
        : 'Escribe tu comentario o sugerencia para el equipo...';

      var sugUI = createSuggestionEditorUI({
        enabled: Boolean(target.initialSuggestMode),
        originalText: origForSuggestion,
        proposedText: origForSuggestion
      });

      var bar = document.createElement('div');
      bar.className = 'comment-composer-bar';

      var leftControls = document.createElement('div');
      leftControls.style.display = 'flex';
      leftControls.style.gap = '6px';
      leftControls.style.flexWrap = 'wrap';
      var sel = createCategorySelect('suggestion');
      leftControls.appendChild(sel);
      leftControls.appendChild(sugUI.toggleBtn);

      var btns = document.createElement('div');
      btns.style.display = 'flex';
      btns.style.gap = '6px';

      var cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn btn-sm';
      cancelBtn.textContent = 'Cancelar';
      cancelBtn.addEventListener('click', function () {
        appState.openComposer = null;
        renderActiveFile();
      });

      var saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'btn btn-sm btn-primary';
      saveBtn.textContent = 'Añadir comentario';
      saveBtn.addEventListener('click', function () {
        var sugPayload = sugUI.getSuggestion();
        var text = ta.value.trim();
        if (!text && !sugPayload) return;
        if (!text && sugPayload) text = 'Propuesta de cambio:';
        ensureAuthorName(function (authorName) {
          var curF = appState.comparison && appState.comparison.files.find(function (f) { return f.path === appState.activePath; });
          var anchor = (curF && target.lineNumber)
            ? CommentRelocator.captureAnchor(curF, target.side, target.lineNumber, target.quote || null)
            : null;
          feedbackMgr.addComment({
            file: appState.activePath,
            scope: target.scope,
            side: target.side,
            lineNumber: target.lineNumber,
            blockIndex: target.blockIndex,
            excerpt: target.selectedText || target.excerpt,
            anchor: anchor,
            suggestion: sugPayload,
            category: sel.value,
            author: authorName,
            text: text
          });
          appState.expandedThreads.add(threadKeyForTarget(appState.activePath, target));
          appState.openComposer = null;
          renderSidebar();
          renderActiveFilePreservingScroll();
          renderDrawerComments();
          syncDirtyUI();
        });
      });

      btns.appendChild(cancelBtn);
      btns.appendChild(saveBtn);
      bar.appendChild(leftControls);
      bar.appendChild(btns);
      box.appendChild(ta);
      box.appendChild(sugUI.wrap);
      box.appendChild(bar);

      setTimeout(function () {
        if (target.initialSuggestMode) sugUI.focusInput();
        else ta.focus();
      }, 20);
      return box;
    }

    function threadKeyForTarget(filePath, target) {
      if (!target || target.scope === 'file') return 'file:' + filePath;
      if (target.scope === 'block') return 'blk:' + filePath + ':' + target.blockIndex;
      return 'line:' + filePath + ':' + (target.side || 'after') + ':' + target.lineNumber;
    }

    function toggleThread(threadKey) {
      if (appState.expandedThreads.has(threadKey)) {
        appState.expandedThreads.delete(threadKey);
      } else {
        appState.expandedThreads.add(threadKey);
      }
      renderActiveFilePreservingScroll();
    }

    function renderActiveFilePreservingScroll() {
      var scroll = $('diff-scroll');
      var top = scroll ? scroll.scrollTop : 0;
      renderActiveFile();
      if (scroll) scroll.scrollTop = top;
    }

    function makeBubbleButton(comments, threadKey, onToggle) {
      var btn = document.createElement('button');
      btn.type = 'button';
      var openC = comments.filter(function (c) { return !feedbackMgr.isCommentResolved(c.id); });
      var allResolved = comments.length > 0 && openC.length === 0;
      var hasBlocker = openC.some(function (c) { return c.category === 'blocker'; });
      var isOpen = appState.expandedThreads.has(threadKey);
      btn.className = 'comment-bubble-btn' +
        (allResolved ? ' all-resolved' : (hasBlocker ? ' has-blocker' : '')) +
        (isOpen ? ' is-open' : '');
      btn.textContent = allResolved
        ? ('✓💬' + (comments.length > 1 ? ' ' + comments.length : ''))
        : (comments.length > 1 ? ('💬 ' + comments.length) : (hasBlocker ? '💬!' : '💬'));
      var first = comments[0];
      btn.title = comments.length + ' hilo(s) — ' + first.author + ': ' + first.text.slice(0, 80) + (allResolved ? ' [Resuelto]' : '') + ' (clic para abrir/ocultar)';
      btn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        onToggle(threadKey);
      });
      return btn;
    }

    function renderThreadBox(comments, composerTarget, threadKey, replyTarget, relocMap) {
      var wrap = document.createElement('div');
      wrap.className = 'comment-thread';
      if (threadKey) wrap.setAttribute('data-thread-key', threadKey);

      if (comments.length > 0 && threadKey) {
        var hdr = document.createElement('div');
        hdr.className = 'thread-header';
        var label = document.createElement('span');
        label.textContent = '💬 ' + comments.length + (comments.length === 1 ? ' hilo' : ' hilos');
        var hdrBtns = document.createElement('div');
        hdrBtns.style.display = 'flex';
        hdrBtns.style.gap = '6px';

        if (replyTarget && !composerTarget) {
          var repBtn = document.createElement('button');
          repBtn.type = 'button';
          repBtn.className = 'btn btn-sm';
          repBtn.textContent = '+ Nuevo comentario aquí';
          repBtn.addEventListener('click', function () {
            openComposerFor(replyTarget);
          });
          hdrBtns.appendChild(repBtn);
        }

        var hideBtn = document.createElement('button');
        hideBtn.type = 'button';
        hideBtn.className = 'btn btn-sm';
        hideBtn.textContent = '✕ Ocultar';
        hideBtn.addEventListener('click', function () {
          appState.expandedThreads.delete(threadKey);
          renderActiveFilePreservingScroll();
        });
        hdrBtns.appendChild(hideBtn);

        hdr.appendChild(label);
        hdr.appendChild(hdrBtns);
        wrap.appendChild(hdr);
      }

      for (var i = 0; i < comments.length; i++) {
        var cm = comments[i];
        var rInfo = relocMap ? relocMap[cm.id] : null;
        wrap.appendChild(renderCommentCard(cm, rInfo));
      }
      if (composerTarget) {
        wrap.appendChild(renderCommentComposer(composerTarget));
      }
      return wrap;
    }

    function isSameTarget(a, b) {
      if (!a || !b || a.scope !== b.scope) return false;
      if (a.scope === 'file') return true;
      if (a.scope === 'block') return a.blockIndex === b.blockIndex;
      return a.side === b.side && a.lineNumber === b.lineNumber;
    }

    function openComposerFor(target) {
      ensureAuthorName(function () {
        appState.openComposer = target;
        appState.expandedThreads.add(threadKeyForTarget(appState.activePath, target));
        renderActiveFilePreservingScroll();
      });
    }

    function collectSelectableTextNodes(rootEl, skipDel) {
      var list = [];
      function walk(node, insideDel, insideMark) {
        if (!node) return;
        if (node.nodeType === 3) {
          if (!insideDel && !insideMark && node.nodeValue) {
            list.push(node);
          }
          return;
        }
        if (node.nodeType !== 1) return;
        var tag = node.tagName;
        var nextDel = insideDel || tag === 'DEL';
        var nextMark = insideMark || (tag === 'MARK' && node.classList && node.classList.contains('comment-quote-mark'));
        if (skipDel && nextDel) return;
        for (var ch = node.firstChild; ch; ch = ch.nextSibling) {
          walk(ch, nextDel, nextMark);
        }
      }
      walk(rootEl, false, false);
      return list;
    }

    function highlightQuotesInElement(contentEl, blkComments, blkStatus, onSelectComment) {
      var quoted = (blkComments || []).filter(function (c) {
        return c.anchor && c.anchor.quote && c.anchor.quote.exact;
      });
      if (quoted.length === 0) return;

      var skipDel = blkStatus !== 'deleted';
      quoted.forEach(function (c) {
        var q = c.anchor.quote;
        var exact = String(q.exact || '').trim();
        if (exact.length < 2) return;

        var nodes = collectSelectableTextNodes(contentEl, skipDel);
        if (nodes.length === 0) return;

        var full = '';
        var spans = [];
        for (var i = 0; i < nodes.length; i++) {
          var txt = nodes[i].nodeValue;
          spans.push({ node: nodes[i], start: full.length, end: full.length + txt.length });
          full += txt;
        }

        var fullLow = full.toLowerCase();
        var exactLow = exact.toLowerCase();
        var prefLow = String(q.prefix || '').toLowerCase();
        var sufLow = String(q.suffix || '').toLowerCase();
        var bestIdx = -1;
        var bestScore = -1;
        var pos = fullLow.indexOf(exactLow);
        while (pos !== -1) {
          var sc = (full.slice(pos, pos + exact.length) === exact) ? 1 : 0.5;
          if (prefLow && fullLow.slice(Math.max(0, pos - prefLow.length - 8), pos).indexOf(prefLow) !== -1) sc += 2;
          if (sufLow && fullLow.slice(pos + exact.length, pos + exact.length + sufLow.length + 8).indexOf(sufLow) !== -1) sc += 2;
          if (sc > bestScore) {
            bestScore = sc;
            bestIdx = pos;
          }
          pos = fullLow.indexOf(exactLow, pos + 1);
        }
        if (bestIdx === -1) return;

        var mStart = bestIdx;
        var mEnd = bestIdx + exact.length;
        var isRes = feedbackMgr.isCommentResolved(c.id);
        var segments = [];
        for (var s = 0; s < spans.length; s++) {
          var sp = spans[s];
          if (sp.end <= mStart || sp.start >= mEnd) continue;
          segments.push({
            node: sp.node,
            localStart: Math.max(0, mStart - sp.start),
            localEnd: Math.min(sp.node.nodeValue.length, mEnd - sp.start)
          });
        }

        for (var k = segments.length - 1; k >= 0; k--) {
          var seg = segments[k];
          var raw = seg.node.nodeValue;
          var before = raw.slice(0, seg.localStart);
          var mid = raw.slice(seg.localStart, seg.localEnd);
          var after = raw.slice(seg.localEnd);
          if (!mid) continue;
          var frag = document.createDocumentFragment();
          if (before) frag.appendChild(document.createTextNode(before));
          var mk = document.createElement('mark');
          mk.className = 'comment-quote-mark' + (isRes ? ' is-resolved' : '');
          mk.setAttribute('data-comment-id', c.id);
          mk.title = (c.author || 'Revisor') + ': ' + (c.text || '');
          mk.textContent = mid;
          mk.addEventListener('click', (function (cm) {
            return function (ev) {
              ev.stopPropagation();
              onSelectComment(cm);
            };
          })(c));
          frag.appendChild(mk);
          if (after) frag.appendChild(document.createTextNode(after));
          if (seg.node.parentNode) {
            seg.node.parentNode.replaceChild(frag, seg.node);
          }
        }
      });
    }

    function renderActiveFile() {
      hideSelectionPopover();
      var header = $('active-file-header');
      var scroll = $('diff-scroll');
      if (!appState.comparison || !appState.activePath) {
        header.classList.add('hidden');
        scroll.innerHTML = '<div class="empty-state">No hay archivos seleccionados.</div>';
        return;
      }

      var file = appState.comparison.files.find(function (f) { return f.path === appState.activePath; });
      if (!file) {
        header.classList.add('hidden');
        scroll.innerHTML = '<div class="empty-state">Archivo no encontrado.</div>';
        return;
      }

      header.classList.remove('hidden');
      $('active-file-path').textContent = (file.status === 'renamed' && file.oldPath) ? (file.oldPath + ' → ' + file.path) : file.path;
      $('active-add-count').textContent = '+' + file.additions;
      $('active-del-count').textContent = '-' + file.deletions;
      $('chk-file-reviewed').checked = feedbackMgr.isReviewed(file.path);

      var statusLabels = {
        modified: ['Modificado', 'pill-mod'],
        renamed: ['Renombrado', 'pill-ren'],
        added: ['Añadido', 'pill-add'],
        deleted: ['Eliminado', 'pill-del'],
        unchanged: ['Sin cambios', 'pill-eq']
      };
      var sInfo = statusLabels[file.status] || statusLabels.unchanged;
      $('active-status-pill').textContent = sInfo[0];
      $('active-status-pill').className = 'pill ' + sInfo[1];

      // 5-block diffstat meter
      var blocksEl = $('active-diffstat-blocks');
      blocksEl.innerHTML = '';
      var tot = file.additions + file.deletions;
      var addBlocks = tot ? Math.round((file.additions / tot) * 5) : 0;
      var delBlocks = tot ? Math.min(5 - addBlocks, Math.round((file.deletions / tot) * 5)) : 0;
      for (var b = 0; b < 5; b++) {
        var sp = document.createElement('span');
        if (b < addBlocks) sp.className = 'add';
        else if (b < addBlocks + delBlocks) sp.className = 'del';
        blocksEl.appendChild(sp);
      }

      scroll.innerHTML = '';
      var rootFileComments = getCommentsForComparisonFile(file, { onlyRoot: true });
      var relocMap = CommentRelocator.relocateCommentsForFile(rootFileComments, file);

      // Build relocated view of comments (effective side & lineNumber for this round)
      var fileComments = rootFileComments.map(function (c) {
        var r = relocMap[c.id];
        if (!r || c.scope === 'file') return c;
        return Object.assign({}, c, {
          side: r.side,
          lineNumber: r.lineNumber,
          _relocStatus: r.status
        });
      });

      // Outdated comments (level 5: original text & section disappeared)
      var outdatedComments = fileComments.filter(function (c) { return c._relocStatus === 'outdated'; });
      if (outdatedComments.length > 0) {
        var outKey = 'outdated:' + file.path;
        var outWrap = document.createElement('div');
        outWrap.className = 'file-comments-section';
        if (appState.expandedThreads.has(outKey)) {
          outWrap.appendChild(renderThreadBox(outdatedComments, null, outKey, null, relocMap));
        } else {
          var obar = document.createElement('div');
          obar.className = 'outdated-comments-bar';
          obar.setAttribute('data-thread-key', outKey);
          obar.innerHTML = '<span>⚠ ' + outdatedComments.length + ' comentario(s) desactualizado(s) de rondas anteriores</span><span>Ver ▾</span>';
          obar.addEventListener('click', function () { toggleThread(outKey); });
          outWrap.appendChild(obar);
        }
        scroll.appendChild(outWrap);
      }

      // File-level comments at top (collapsed bar by default, expandable on click)
      var topComments = fileComments.filter(function (c) { return c.scope === 'file'; });
      var fileTarget = { scope: 'file', side: null, lineNumber: null, blockIndex: null, excerpt: '' };
      var fileThreadKey = threadKeyForTarget(file.path, fileTarget);
      var topComposer = isSameTarget(appState.openComposer, fileTarget);
      if (topComments.length > 0 || topComposer) {
        var fcWrap = document.createElement('div');
        fcWrap.className = 'file-comments-section';
        if (appState.expandedThreads.has(fileThreadKey) || topComposer) {
          fcWrap.appendChild(renderThreadBox(topComments, topComposer ? appState.openComposer : null, fileThreadKey, fileTarget, relocMap));
        } else {
          var bar = document.createElement('div');
          bar.className = 'file-comments-bar';
          bar.setAttribute('data-thread-key', fileThreadKey);
          var leftLbl = document.createElement('span');
          leftLbl.textContent = '💬 ' + topComments.length + (topComments.length === 1 ? ' comentario general del archivo' : ' comentarios generales del archivo');
          var rightHint = document.createElement('span');
          rightHint.style.color = 'var(--accent)';
          rightHint.style.fontWeight = '600';
          rightHint.textContent = 'Ver ▾';
          bar.appendChild(leftLbl);
          bar.appendChild(rightHint);
          bar.addEventListener('click', function () { toggleThread(fileThreadKey); });
          fcWrap.appendChild(bar);
        }
        scroll.appendChild(fcWrap);
      }

      var effectiveMode = file.isMarkdown ? appState.viewMode : (appState.viewMode === 'visual' ? 'split' : appState.viewMode);
      var subToggle = $('visual-submode-toggle');
      if (subToggle) subToggle.classList.toggle('hidden', effectiveMode !== 'visual');

      if (effectiveMode === 'visual') {
        renderVisualMarkdownView(scroll, file, fileComments, relocMap);
      } else if (effectiveMode === 'split') {
        renderSplitDiffView(scroll, file, fileComments, relocMap);
      } else {
        renderUnifiedDiffView(scroll, file, fileComments, relocMap);
      }
    }

    function mapCommentsToBlocks(blocks, fileComments) {
      var byBlk = Object.create(null);
      for (var bi = 0; bi < blocks.length; bi++) byBlk[blocks[bi].blockIndex] = [];

      var nonFile = fileComments.filter(function (c) { return c.scope !== 'file' && c._relocStatus !== 'outdated'; });
      for (var i = 0; i < nonFile.length; i++) {
        var c = nonFile[i];
        var matchedIdx = -1;
        if (c.lineNumber) {
          for (var j = 0; j < blocks.length; j++) {
            var b = blocks[j];
            if (b.status === 'deleted' && c.side === 'after') continue;
            if (b.status === 'added' && c.side === 'before') continue;
            if (c.lineNumber >= b.startLine && c.lineNumber <= b.endLine) {
              matchedIdx = b.blockIndex;
              break;
            }
          }
          // Fallback for comments on blank lines between blocks
          if (matchedIdx === -1 && blocks.length > 0) {
            var best = blocks[0].blockIndex;
            for (var k = 0; k < blocks.length; k++) {
              var bk = blocks[k];
              if (bk.status === 'deleted' && c.side === 'after') continue;
              if (bk.status === 'added' && c.side === 'before') continue;
              if (bk.startLine <= c.lineNumber) best = bk.blockIndex;
            }
            matchedIdx = best;
          }
        } else if (c.scope === 'block' && c.blockIndex != null && byBlk[c.blockIndex]) {
          matchedIdx = c.blockIndex;
        }
        if (matchedIdx !== -1 && byBlk[matchedIdx]) {
          byBlk[matchedIdx].push(c);
        }
      }
      return byBlk;
    }

    function renderVisualMarkdownView(container, file, fileComments, relocMap) {
      var blocks = MarkdownVisualDiff.diffMarkdownBlocks(file.oldText, file.newText, {
        docPath: file.path,
        beforeAssets: appState.beforeAssets,
        afterAssets: appState.afterAssets,
        sharedAssets: appState.sharedAssets
      });
      var box = document.createElement('div');
      box.className = 'md-visual-container md-rendered';

      if (blocks.length === 0) {
        box.innerHTML = '<div class="empty-state">Documento vacío.</div>';
        container.appendChild(box);
        return;
      }

      var isCleanMode = appState.visualMode === 'clean';
      var commentsByBlock = mapCommentsToBlocks(blocks, fileComments);
      var tocEntries = MarkdownVisualDiff.extractToc(blocks, commentsByBlock, feedbackMgr.isCommentResolved);
      if (tocEntries.length >= 2) {
        var tocBox = document.createElement('div');
        tocBox.className = 'md-toc-box';
        var tocHead = document.createElement('div');
        tocHead.className = 'md-toc-head';
        var tocTitle = document.createElement('span');
        tocTitle.textContent = '📑 Índice de secciones (' + tocEntries.length + ')';
        var tocToggle = document.createElement('button');
        tocToggle.type = 'button';
        tocToggle.className = 'btn btn-sm';
        tocToggle.textContent = appState.tocCollapsed ? 'Mostrar ▾' : 'Ocultar ▴';
        tocToggle.addEventListener('click', function () {
          appState.tocCollapsed = !appState.tocCollapsed;
          renderActiveFilePreservingScroll();
        });
        tocHead.appendChild(tocTitle);
        tocHead.appendChild(tocToggle);
        tocBox.appendChild(tocHead);

        if (!appState.tocCollapsed) {
          var tocList = document.createElement('div');
          tocList.className = 'md-toc-list';
          tocEntries.forEach(function (entry) {
            var itemBtn = document.createElement('button');
            itemBtn.type = 'button';
            itemBtn.className = 'md-toc-item';
            itemBtn.style.paddingLeft = (6 + Math.max(0, entry.level - 1) * 14) + 'px';
            var labelSpan = document.createElement('span');
            labelSpan.textContent = entry.text;
            var metaSpan = document.createElement('span');
            metaSpan.className = 'md-toc-meta';
            if (entry.hasChanges && !isCleanMode) {
              var dot = document.createElement('span');
              dot.className = 'md-toc-dot';
              dot.title = 'Sección con cambios';
              metaSpan.appendChild(dot);
            }
            if (entry.blockers > 0) {
              var bdgB = document.createElement('span');
              bdgB.className = 'comment-count-badge has-blocker';
              bdgB.textContent = '🔴 ' + entry.blockers;
              metaSpan.appendChild(bdgB);
            } else if (entry.openComments > 0) {
              var bdgC = document.createElement('span');
              bdgC.className = 'comment-count-badge';
              bdgC.textContent = '💬 ' + entry.openComments;
              metaSpan.appendChild(bdgC);
            }
            itemBtn.appendChild(labelSpan);
            itemBtn.appendChild(metaSpan);
            itemBtn.addEventListener('click', function () {
              if (!appState.fullContext) {
                MarkdownVisualDiff.buildVisualHunks(blocks, 1).forEach(function (vh) {
                  if (vh.type === 'collapsed' && vh.blocks.some(function (b) { return b.blockIndex === entry.blockIndex; })) {
                    appState.expandedHunks.add(file.path + ':' + vh.id);
                  }
                });
                renderActiveFile();
              }
              var targetEl = document.querySelector('#diff-scroll .md-block-content[data-block-index="' + entry.blockIndex + '"]');
              if (targetEl) targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
            });
            tocList.appendChild(itemBtn);
          });
          tocBox.appendChild(tocList);
        }
        container.appendChild(tocBox);
      }

      var statusTag = { equal: '', modified: 'Modificado', added: 'Añadido', deleted: 'Eliminado' };
      var items = appState.fullContext
        ? blocks.map(function (b) { return { type: 'block', block: b }; })
        : MarkdownVisualDiff.buildVisualHunks(blocks, 1);

      function appendVisualBlock(blk) {
        if (isCleanMode && blk.status === 'deleted') return;
        var wrap = document.createElement('div');
        var cls = 'md-block-wrap';
        if (!isCleanMode && blk.status !== 'equal') cls += ' blk-' + blk.status + ' change-anchor';
        wrap.className = cls;

        var blkComments = commentsByBlock[blk.blockIndex] || [];

        var blkTarget = {
          scope: 'block',
          side: blk.side,
          lineNumber: blk.startLine,
          blockIndex: blk.blockIndex,
          excerpt: blk.excerpt
        };
        var threadKey = threadKeyForTarget(file.path, blkTarget);
        wrap.setAttribute('data-thread-key', threadKey);
        wrap.setAttribute('data-line-ref', (blk.side === 'before' ? 'b:' : 'a:') + blk.startLine);
        wrap.setAttribute('data-line-range', blk.startLine + ':' + blk.endLine);

        var toolbar = document.createElement('div');
        toolbar.className = 'md-block-toolbar';
        var tagSpan = document.createElement('span');
        tagSpan.className = 'blk-tag';
        tagSpan.textContent = (!isCleanMode && statusTag[blk.status]) ? (statusTag[blk.status] + ' · L' + blk.startLine) : ('L' + blk.startLine);

        var rightBtns = document.createElement('div');
        rightBtns.className = 'blk-actions-right';

        if (blkComments.length > 0) {
          rightBtns.appendChild(makeBubbleButton(blkComments, threadKey, toggleThread));
        }

        var cBtn = document.createElement('button');
        cBtn.type = 'button';
        cBtn.className = 'blk-comment-btn';
        cBtn.textContent = '💬 Comentar bloque';
        cBtn.addEventListener('click', function () {
          openComposerFor(blkTarget);
        });
        rightBtns.appendChild(cBtn);

        toolbar.appendChild(tagSpan);
        toolbar.appendChild(rightBtns);
        wrap.appendChild(toolbar);

        var content = document.createElement('div');
        content.className = 'md-block-content';
        content.setAttribute('data-block-index', String(blk.blockIndex));
        content.setAttribute('data-block-side', blk.side);
        content.setAttribute('data-block-status', blk.status);
        content.setAttribute('data-line-range', blk.startLine + ':' + blk.endLine);
        content.innerHTML = isCleanMode ? (blk.cleanHtml || blk.html) : blk.html;
        highlightQuotesInElement(content, blkComments, isCleanMode ? 'equal' : blk.status, function () {
          appState.expandedThreads.add(threadKey);
          renderActiveFilePreservingScroll();
        });
        wrap.appendChild(content);

        var isComp = isSameTarget(appState.openComposer, blkTarget);
        var isExpanded = appState.expandedThreads.has(threadKey);

        if ((blkComments.length > 0 && isExpanded) || isComp) {
          wrap.appendChild(renderThreadBox(blkComments, isComp ? appState.openComposer : null, threadKey, blkTarget, relocMap));
        }

        box.appendChild(wrap);
      }

      items.forEach(function (it) {
        if (it.type === 'block') {
          appendVisualBlock(it.block);
        } else if (appState.expandedHunks.has(file.path + ':' + it.id)) {
          it.blocks.forEach(appendVisualBlock);
        } else {
          var hiddenCount = it.blocks.reduce(function (acc, b) {
            return acc + (commentsByBlock[b.blockIndex] ? commentsByBlock[b.blockIndex].length : 0);
          }, 0);
          var sep = document.createElement('div');
          sep.className = 'visual-hunk-sep';
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'hunk-expand-btn';
          btn.textContent = '↕ Mostrar ' + it.count + ' bloques sin cambios' + (hiddenCount > 0 ? ' (💬 ' + hiddenCount + ')' : '');
          btn.addEventListener('click', function () {
            appState.expandedHunks.add(file.path + ':' + it.id);
            renderActiveFilePreservingScroll();
          });
          sep.appendChild(btn);
          box.appendChild(sep);
        }
      });

      container.appendChild(box);
    }

    function commentsForLine(fileComments, side, lineNumber) {
      if (!lineNumber) return [];
      return fileComments.filter(function (c) {
        if (c.scope === 'file') return false;
        if (c.lineNumber !== lineNumber) return false;
        if (c.side && side && c.side !== side) return false;
        return true;
      });
    }

    function commentsForUnifiedOp(fileComments, op) {
      if (op.type === 'delete') return commentsForLine(fileComments, 'before', op.oldLine);
      if (op.type === 'insert') return commentsForLine(fileComments, 'after', op.newLine);
      var seen = Object.create(null);
      var res = [];
      commentsForLine(fileComments, 'before', op.oldLine).concat(commentsForLine(fileComments, 'after', op.newLine))
        .forEach(function (c) {
          if (!seen[c.id]) {
            seen[c.id] = true;
            res.push(c);
          }
        });
      return res;
    }

    function renderUnifiedDiffView(container, file, fileComments, relocMap) {
      var box = document.createElement('div');
      box.className = 'diff-box';
      var table = document.createElement('table');
      table.className = 'diff-table';
      table.innerHTML = '<colgroup><col class="col-num"><col class="col-num"><col class="col-act"><col class="col-sign"><col></colgroup>';
      var tbody = document.createElement('tbody');

      var items = appState.fullContext
        ? file.ops.map(function (op) { return { type: 'op', op: op }; })
        : file.hunks;

      function appendOpRow(op) {
        var tr = document.createElement('tr');
        tr.className = 'diff-row ' + (op.type === 'insert' ? 'row-add change-anchor' : op.type === 'delete' ? 'row-del change-anchor' : '');
        if (op.oldLine != null) tr.setAttribute('data-old-line', String(op.oldLine));
        if (op.newLine != null) tr.setAttribute('data-new-line', String(op.newLine));

        var lineComments = commentsForUnifiedOp(fileComments, op);
        var targetSide = op.type === 'delete'
          ? 'before'
          : (op.type === 'equal' && lineComments.length > 0 && lineComments[0].side === 'before' ? 'before' : 'after');
        var targetLine = targetSide === 'before' ? op.oldLine : op.newLine;
        var lineTarget = {
          scope: 'line',
          side: targetSide,
          lineNumber: targetLine,
          blockIndex: null,
          excerpt: op.text
        };
        var threadKey = threadKeyForTarget(file.path, lineTarget);

        var tdOld = document.createElement('td');
        tdOld.className = 'ln';
        tdOld.textContent = op.oldLine != null ? op.oldLine : '';

        var tdNew = document.createElement('td');
        tdNew.className = 'ln';
        tdNew.textContent = op.newLine != null ? op.newLine : '';

        var tdAct = document.createElement('td');
        tdAct.className = 'act-cell';
        if (lineComments.length > 0) {
          tr.setAttribute('data-thread-key', threadKey);
          tdAct.appendChild(makeBubbleButton(lineComments, threadKey, toggleThread));
        } else {
          var addBtn = document.createElement('button');
          addBtn.type = 'button';
          addBtn.className = 'line-add-btn';
          addBtn.textContent = '+';
          addBtn.title = 'Comentar esta línea';
          addBtn.addEventListener('click', function () { openComposerFor(lineTarget); });
          tdAct.appendChild(addBtn);
        }

        var tdSign = document.createElement('td');
        tdSign.className = 'sign';
        tdSign.textContent = op.type === 'insert' ? '+' : op.type === 'delete' ? '-' : ' ';

        var tdCode = document.createElement('td');
        if (op.wordParts) {
          tdCode.innerHTML = renderWordParts(op.wordParts, op.type === 'insert');
        } else {
          tdCode.textContent = op.text;
        }

        tr.appendChild(tdOld);
        tr.appendChild(tdNew);
        tr.appendChild(tdAct);
        tr.appendChild(tdSign);
        tr.appendChild(tdCode);
        tbody.appendChild(tr);

        var isComp = isSameTarget(appState.openComposer, lineTarget) ||
          (op.type === 'equal' && isSameTarget(appState.openComposer, { scope: 'line', side: 'before', lineNumber: op.oldLine, blockIndex: null }));
        var isExpanded = appState.expandedThreads.has(threadKey) ||
          (op.type === 'equal' && appState.expandedThreads.has('line:' + file.path + ':before:' + op.oldLine)) ||
          (op.type === 'equal' && appState.expandedThreads.has('line:' + file.path + ':after:' + op.newLine));
        if ((lineComments.length > 0 && isExpanded) || isComp) {
          var ctr = document.createElement('tr');
          var ctd = document.createElement('td');
          ctd.colSpan = 5;
          ctd.style.padding = '4px 8px';
          ctd.appendChild(renderThreadBox(lineComments, isComp ? appState.openComposer : null, threadKey, lineTarget, relocMap));
          ctr.appendChild(ctd);
          tbody.appendChild(ctr);
        }
      }

      items.forEach(function (it) {
        if (it.type === 'op') {
          appendOpRow(it.op);
        } else if (appState.expandedHunks.has(file.path + ':' + it.id)) {
          it.ops.forEach(appendOpRow);
        } else {
          var hiddenCount = it.ops.reduce(function (acc, o) {
            return acc + commentsForUnifiedOp(fileComments, o).length;
          }, 0);
          var sep = document.createElement('tr');
          sep.className = 'hunk-sep';
          var td = document.createElement('td');
          td.colSpan = 5;
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'hunk-expand-btn';
          btn.textContent = '↕ Mostrar ' + it.count + ' líneas sin cambios' + (hiddenCount > 0 ? ' (💬 ' + hiddenCount + ')' : '');
          btn.addEventListener('click', function () {
            appState.expandedHunks.add(file.path + ':' + it.id);
            renderActiveFilePreservingScroll();
          });
          td.appendChild(btn);
          sep.appendChild(td);
          tbody.appendChild(sep);
        }
      });

      table.appendChild(tbody);
      box.appendChild(table);
      container.appendChild(box);
    }

    function renderSplitDiffView(container, file, fileComments, relocMap) {
      var box = document.createElement('div');
      box.className = 'diff-box';
      var table = document.createElement('table');
      table.className = 'diff-table';
      table.innerHTML = '<colgroup><col class="col-num"><col class="col-act"><col><col class="col-num"><col class="col-act"><col></colgroup>';
      var tbody = document.createElement('tbody');

      // Header row for Before / After
      var headTr = document.createElement('tr');
      headTr.innerHTML = '<th colspan="3" style="text-align:left;padding:6px 10px;background:var(--surface-2);border-bottom:1px solid var(--border);font-family:var(--font-sans);">Antes (' +
        MarkdownVisualDiff.escapeHtml(appState.beforeLabel) + ')</th>' +
        '<th colspan="3" style="text-align:left;padding:6px 10px;background:var(--surface-2);border-bottom:1px solid var(--border);border-left:1px solid var(--border);font-family:var(--font-sans);">Después (' +
        MarkdownVisualDiff.escapeHtml(appState.afterLabel) + ')</th>';
      tbody.appendChild(headTr);

      var items = appState.fullContext
        ? file.splitRows.map(function (r) { return { type: 'row', row: r }; })
        : file.splitHunks;

      function appendSplitRow(pair) {
        var tr = document.createElement('tr');
        var isChanged = (pair.left && pair.left.type !== 'equal') || (pair.right && pair.right.type !== 'equal');
        tr.className = 'diff-row' + (isChanged ? ' change-anchor' : '');
        if (pair.left && pair.left.oldLine != null) tr.setAttribute('data-old-line', String(pair.left.oldLine));
        if (pair.right && pair.right.newLine != null) tr.setAttribute('data-new-line', String(pair.right.newLine));

        var leftC = pair.left ? commentsForLine(fileComments, 'before', pair.left.oldLine) : [];
        var rightC = pair.right ? commentsForLine(fileComments, 'after', pair.right.newLine) : [];

        function appendSide(op, sideName, extraBorder, sideComments) {
          var tdLn = document.createElement('td');
          tdLn.className = 'ln';
          if (extraBorder) tdLn.style.borderLeft = '1px solid var(--border)';

          var tdAct = document.createElement('td');
          tdAct.className = 'act-cell';

          var tdCode = document.createElement('td');

          if (!op) {
            tdLn.classList.add('cell-empty');
            tdAct.classList.add('cell-empty');
            tdCode.classList.add('cell-empty');
          } else {
            var ln = sideName === 'before' ? op.oldLine : op.newLine;
            tdLn.textContent = ln != null ? ln : '';
            if (op.type === 'delete') {
              tdLn.classList.add('cell-del-ln');
              tdAct.classList.add('cell-del');
              tdCode.classList.add('cell-del');
            } else if (op.type === 'insert') {
              tdLn.classList.add('cell-add-ln');
              tdAct.classList.add('cell-add');
              tdCode.classList.add('cell-add');
            }
            if (op.wordParts) {
              tdCode.innerHTML = renderWordParts(op.wordParts, op.type === 'insert');
            } else {
              tdCode.textContent = op.text;
            }
            var target = {
              scope: 'line',
              side: sideName,
              lineNumber: ln,
              blockIndex: null,
              excerpt: op.text
            };
            var tKey = threadKeyForTarget(file.path, target);
            if (sideComments.length > 0) {
              if (!tr.getAttribute('data-thread-key')) tr.setAttribute('data-thread-key', tKey);
              tdAct.appendChild(makeBubbleButton(sideComments, tKey, toggleThread));
            } else {
              var btn = document.createElement('button');
              btn.type = 'button';
              btn.className = 'line-add-btn';
              btn.textContent = '+';
              btn.title = 'Comentar esta línea';
              btn.addEventListener('click', function () { openComposerFor(target); });
              tdAct.appendChild(btn);
            }
          }

          tr.appendChild(tdLn);
          tr.appendChild(tdAct);
          tr.appendChild(tdCode);
        }

        appendSide(pair.left, 'before', false, leftC);
        appendSide(pair.right, 'after', true, rightC);
        tbody.appendChild(tr);

        var mergedC = leftC.concat(rightC);
        var leftTarget = pair.left ? { scope: 'line', side: 'before', lineNumber: pair.left.oldLine, blockIndex: null, excerpt: pair.left.text } : null;
        var rightTarget = pair.right ? { scope: 'line', side: 'after', lineNumber: pair.right.newLine, blockIndex: null, excerpt: pair.right.text } : null;
        var leftKey = leftTarget ? threadKeyForTarget(file.path, leftTarget) : null;
        var rightKey = rightTarget ? threadKeyForTarget(file.path, rightTarget) : null;

        var compLeft = leftTarget && isSameTarget(appState.openComposer, leftTarget);
        var compRight = rightTarget && isSameTarget(appState.openComposer, rightTarget);
        var activeKey = (rightC.length > 0 || compRight) ? rightKey : leftKey;
        var replyTgt = (rightC.length > 0 || compRight) ? rightTarget : leftTarget;
        var isExpanded = (leftKey && leftC.length > 0 && appState.expandedThreads.has(leftKey)) ||
                         (rightKey && rightC.length > 0 && appState.expandedThreads.has(rightKey));

        if ((mergedC.length > 0 && isExpanded) || compLeft || compRight) {
          var ctr = document.createElement('tr');
          var ctd = document.createElement('td');
          ctd.colSpan = 6;
          ctd.style.padding = '4px 8px';
          ctd.appendChild(renderThreadBox(mergedC, (compLeft || compRight) ? appState.openComposer : null, activeKey, replyTgt, relocMap));
          ctr.appendChild(ctd);
          tbody.appendChild(ctr);
        }
      }

      items.forEach(function (it) {
        if (it.type === 'row') {
          appendSplitRow(it.row);
        } else if (appState.expandedHunks.has(file.path + ':' + it.id)) {
          it.rows.forEach(appendSplitRow);
        } else {
          var hiddenCount = it.rows.reduce(function (acc, r) {
            var lc = r.left ? commentsForLine(fileComments, 'before', r.left.oldLine).length : 0;
            var rc = r.right ? commentsForLine(fileComments, 'after', r.right.newLine).length : 0;
            return acc + lc + rc;
          }, 0);
          var sep = document.createElement('tr');
          sep.className = 'hunk-sep';
          var td = document.createElement('td');
          td.colSpan = 6;
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'hunk-expand-btn';
          btn.textContent = '↕ Mostrar ' + it.count + ' líneas sin cambios' + (hiddenCount > 0 ? ' (💬 ' + hiddenCount + ')' : '');
          btn.addEventListener('click', function () {
            appState.expandedHunks.add(file.path + ':' + it.id);
            renderActiveFilePreservingScroll();
          });
          td.appendChild(btn);
          sep.appendChild(td);
          tbody.appendChild(sep);
        }
      });

      table.appendChild(tbody);
      box.appendChild(table);
      container.appendChild(box);
    }

    function renderDrawerComments() {
      var authorSel = $('filter-comment-author');
      var prevAuth = authorSel.value || 'all';
      authorSel.innerHTML = '<option value="all">Todos los autores</option>';
      feedbackMgr.getAuthors().forEach(function (a) {
        var opt = document.createElement('option');
        opt.value = a;
        opt.textContent = a;
        if (a === prevAuth) opt.selected = true;
        authorSel.appendChild(opt);
      });

      var myBtn = $('btn-filter-my-comments');
      var me = feedbackMgr.getAuthor();
      var myCount = me ? feedbackMgr.getComments({ onlyRoot: true }).filter(function (c) {
        return FolderLoader.stripAccents(c.author) === FolderLoader.stripAccents(me);
      }).length : 0;
      myBtn.textContent = '👤 Mis comentarios' + (me ? ' (' + myCount + ')' : '');
      myBtn.classList.toggle('btn-chip-active', appState.onlyMyComments);
      authorSel.disabled = appState.onlyMyComments;

      var pendBtn = $('btn-filter-pending-comments');
      var openCount = feedbackMgr.getComments({ onlyRoot: true, resolution: 'open' }).length;
      pendBtn.textContent = '⏳ Solo pendientes (' + openCount + ')';
      pendBtn.classList.toggle('btn-chip-active', appState.onlyPendingComments);

      var catFilter = $('filter-comment-category').value || 'all';
      var list = feedbackMgr.getComments({
        onlyRoot: true,
        author: appState.onlyMyComments ? 'all' : authorSel.value,
        category: catFilter,
        resolution: appState.onlyPendingComments ? 'open' : 'all'
      });
      if (appState.onlyMyComments && me) {
        list = list.filter(function (c) {
          return FolderLoader.stripAccents(c.author) === FolderLoader.stripAccents(me);
        });
      }

      var container = $('drawer-comments-list');
      container.innerHTML = '';
      if (list.length === 0) {
        container.innerHTML = '<div class="empty-state" style="padding:28px 10px;">Sin comentarios para este filtro.</div>';
        return;
      }

      list.forEach(function (c) {
        var catInfo = FeedbackManager.CATEGORIES[c.category] || FeedbackManager.CATEGORIES.suggestion;
        var isRes = feedbackMgr.isCommentResolved(c.id);
        var replyCount = feedbackMgr.getReplies(c.id).length;
        var targetF = appState.comparison && appState.comparison.files.find(function (f) { return f.path === c.file || f.oldPath === c.file; });
        var navPath = targetF ? targetF.path : c.file;
        var reloc = targetF ? CommentRelocator.relocateCommentForFile(c, targetF) : null;
        var effLine = (reloc && reloc.lineNumber) ? reloc.lineNumber : c.lineNumber;
        var effSide = (reloc && reloc.side) ? reloc.side : c.side;

        var item = document.createElement('div');
        item.className = 'drawer-item';
        item.innerHTML =
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">' +
            '<span style="display:inline-flex;gap:4px;align-items:center;">' +
              '<span class="cat-badge ' + catInfo.cls + '">' + catInfo.label + '</span>' +
              (isRes ? '<span class="resolved-badge">✓ Resuelto</span>' : '') +
              (reloc && reloc.status === 'outdated' ? '<span class="relocation-badge">⚠ Desact.</span>' : '') +
            '</span>' +
            '<span style="font-size:11px;color:var(--text-subtle);">' + MarkdownVisualDiff.escapeHtml(c.author) + (replyCount ? ' · ' + replyCount + ' resp.' : '') + '</span>' +
          '</div>' +
          '<div style="font-family:var(--font-mono);font-size:12px;font-weight:600;margin-top:4px;">' +
            MarkdownVisualDiff.escapeHtml(navPath) + (effLine ? ' : L' + effLine : '') +
          '</div>' +
          (c.excerpt ? '<div class="drawer-excerpt">' + MarkdownVisualDiff.escapeHtml(c.excerpt) + '</div>' : '') +
          '<div style="font-size:13px;margin-top:4px;">' + MarkdownVisualDiff.escapeHtml(c.text) + '</div>';

        item.addEventListener('click', function () {
          appState.activePath = navPath;
          var effComment = Object.assign({}, c, { side: effSide, lineNumber: effLine });
          var tKey = (reloc && reloc.status === 'outdated') ? ('outdated:' + navPath) : threadKeyForTarget(navPath, effComment);
          appState.expandedThreads.add(tKey);
          if (effLine) {
            appState.expandedThreads.add('line:' + navPath + ':' + (effSide || 'after') + ':' + effLine);
          }
          if (targetF) {
            if (!appState.fullContext) {
              targetF.hunks.forEach(function (h) {
                if (h.type === 'collapsed' && h.ops.some(function (o) { return commentsForUnifiedOp([effComment], o).length > 0; })) {
                  appState.expandedHunks.add(navPath + ':' + h.id);
                }
              });
              targetF.splitHunks.forEach(function (h) {
                if (h.type === 'collapsed' && h.rows.some(function (r) {
                  return (r.left && commentsForLine([effComment], 'before', r.left.oldLine).length > 0) ||
                         (r.right && commentsForLine([effComment], 'after', r.right.newLine).length > 0);
                })) {
                  appState.expandedHunks.add(navPath + ':' + h.id);
                }
              });
            }
            if (targetF.isMarkdown) {
              var blks = MarkdownVisualDiff.diffMarkdownBlocks(targetF.oldText, targetF.newText, {
                docPath: targetF.path,
                beforeAssets: appState.beforeAssets,
                afterAssets: appState.afterAssets,
                sharedAssets: appState.sharedAssets
              });
              var mapped = mapCommentsToBlocks(blks, [Object.assign({}, effComment, { _relocStatus: reloc ? reloc.status : 'exact' })]);
              Object.keys(mapped).forEach(function (bIdx) {
                if (mapped[bIdx].length > 0) appState.expandedThreads.add('blk:' + navPath + ':' + bIdx);
              });
              if (!appState.fullContext) {
                MarkdownVisualDiff.buildVisualHunks(blks, 1).forEach(function (vh) {
                  if (vh.type === 'collapsed' && vh.blocks.some(function (b) { return mapped[b.blockIndex] && mapped[b.blockIndex].length > 0; })) {
                    appState.expandedHunks.add(navPath + ':' + vh.id);
                  }
                });
              }
            }
          }
          renderSidebar();
          renderActiveFile();
          setTimeout(function () {
            var el = document.querySelector('#diff-scroll [data-thread-key="' + CSS.escape(tKey) + '"]') ||
                     document.querySelector('#diff-scroll .comment-thread');
            if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }, 30);
        });
        container.appendChild(item);
      });
    }

    function formatFeedbackChangeSummary(res) {
      var parts = [];
      if (res.addedComments > 0) parts.push('+' + res.addedComments + ' nuevos');
      if (res.updatedComments > 0) parts.push(res.updatedComments + ' editados');
      if (res.updatedResolutions > 0) parts.push(res.updatedResolutions + ' resoluciones');
      if (res.removedComments > 0) parts.push(res.removedComments + ' eliminados');
      if (res.updatedReviews > 0) parts.push(res.updatedReviews + ' revisados');
      return parts.join(', ');
    }

    async function refreshFeedbackFromDisk(opts) {
      var o = opts || {};
      if (o.isAuto && (!appState.rootDirHandle || appState.isSnapshotMode)) {
        return;
      }
      if (appState.rootDirHandle) {
        try {
          var jsonEntries = await FolderLoader.readFeedbackFromDirectoryHandle(appState.rootDirHandle);
          var payloads = jsonEntries.map(function (it) {
            return { filename: it.filename, data: it.rawText };
          });
          var res = feedbackMgr.importFeedbackPayloads(payloads);
          if (o.isAuto) {
            if (!res.hasChanges) {
              var ctrlEl = $('auto-refresh-control');
              var stNow = autoRefreshCtrl.getState();
              if (ctrlEl && stNow.running) {
                ctrlEl.title = 'Refresco automático activo cada ' + stNow.intervalSec + ' s · Última comprobación: ' + new Date().toTimeString().slice(0, 8);
              }
              return;
            }
            renderSidebar();
            renderDrawerComments();
            syncDirtyUI();
            var hasOpenEditor = Boolean(appState.openComposer || appState.editingCommentId || appState.replyingToId);
            if (!hasOpenEditor) {
              renderActiveFilePreservingScroll();
            }
            showAutoRefreshNotification({
              variant: 'update',
              title: '🔔 Novedades incorporadas (feedback/)',
              message: formatFeedbackChangeSummary(res) +
                (hasOpenEditor ? ' · El documento se actualizará al cerrar el editor.' : ''),
              showCommentsAction: true,
              durationMs: 9000
            });
            return;
          }

          renderSidebar();
          renderActiveFilePreservingScroll();
          renderDrawerComments();
          syncDirtyUI();
          if (res.hasChanges) {
            showAutoRefreshNotification({
              variant: 'update',
              title: '🔔 Feedback actualizado',
              message: formatFeedbackChangeSummary(res) + '.',
              showCommentsAction: true,
              durationMs: 7500
            });
          } else if (!o.silentIfNoChanges) {
            showToast('✓ Sin novedades en feedback/ (' + res.importedFiles + ' ficheros revisados).');
          }
        } catch (e) {
          if (!o.isAuto) {
            showToast('No se pudo refrescar feedback/: ' + e.message);
          }
        }
        return;
      }

      if (appState.isSnapshotMode) {
        showToast('Este es un informe HTML estático; usa "📥 Importar JSON (N)" si quieres cargar comentarios adicionales.');
        return;
      }

      $('input-feedback-files').value = '';
      $('input-feedback-files').click();
    }

    async function saveFeedbackAction() {
      ensureAuthorName(async function (authorName) {
        var onlyMine = !$('chk-export-all-authors').checked && feedbackMgr.getAuthors().some(function (a) {
          return FolderLoader.stripAccents(a) !== FolderLoader.stripAccents(authorName);
        });
        var payload = feedbackMgr.exportFeedbackJson({
          onlyCurrentAuthor: onlyMine,
          reportMeta: appState.reportMeta || {},
          totalFiles: appState.comparison ? appState.comparison.stats.totalFiles : 0
        });
        var filename = FeedbackManager.buildFeedbackFilename(authorName);
        var jsonText = JSON.stringify(payload, null, 2);

        // Try direct write into feedback/ inside rootDirHandle if available
        var writeErrorMsg = '';
        if (appState.rootDirHandle && typeof appState.rootDirHandle.getDirectoryHandle === 'function') {
          try {
            var fbDir = await appState.rootDirHandle.getDirectoryHandle('feedback', { create: true });
            var fileHandle = await fbDir.getFileHandle(filename, { create: true });
            var writable = await fileHandle.createWritable();
            await writable.write(jsonText);
            await writable.close();
            feedbackMgr.markSaved();
            syncDirtyUI();
            showToast('💾 Guardado en feedback/' + filename);
            await refreshFeedbackFromDisk({ silentIfNoChanges: true });
            return;
          } catch (err) {
            writeErrorMsg = (err && err.message) ? err.message : 'Permiso denegado o archivo bloqueado (p. ej. por OneDrive/SharePoint).';
          }
        }

        downloadTextFile(filename, jsonText, 'application/json;charset=utf-8');
        feedbackMgr.markSaved();
        syncDirtyUI();
        if (writeErrorMsg) {
          showToast('Guardado directo fallido; se descargó ' + filename + '.');
          showAutoRefreshNotification({
            variant: 'warning',
            title: '⚠️ No se pudo escribir en feedback/',
            message: 'Motivo: ' + writeErrorMsg + ' Se descargó una copia local (' + filename + '). Puedes reintentar o copiarlo manualmente en feedback/.',
            durationMs: 12000,
            actionLabel: '↻ Reintentar guardado en carpeta',
            onAction: function () { saveFeedbackAction(); }
          });
        } else {
          showToast('Feedback descargado como ' + filename);
        }
      });
    }

    function navigateChange(delta) {
      var anchors = Array.from(document.querySelectorAll('#diff-scroll .change-anchor'));
      if (anchors.length === 0) return;
      appState.activeChangeIndex = (appState.activeChangeIndex + delta + anchors.length) % anchors.length;
      anchors[appState.activeChangeIndex].scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    function navigateOpenComment(delta) {
      if (!appState.comparison || !appState.activePath) return;
      var file = appState.comparison.files.find(function (f) { return f.path === appState.activePath; });
      if (!file) return;
      var openList = getCommentsForComparisonFile(file, { onlyRoot: true, resolution: 'open' });
      if (openList.length === 0) {
        showToast('No hay comentarios pendientes en este archivo.');
        return;
      }
      var relocMap = CommentRelocator.relocateCommentsForFile(openList, file);
      var items = openList.map(function (c) {
        var r = relocMap[c.id];
        var effLine = (r && r.lineNumber) ? r.lineNumber : (c.lineNumber || 0);
        var effSide = (r && r.side) ? r.side : c.side;
        return {
          comment: c,
          reloc: r,
          effLine: effLine,
          effSide: effSide,
          effObj: Object.assign({}, c, { side: effSide, lineNumber: effLine, _relocStatus: r ? r.status : 'exact' })
        };
      }).sort(function (a, b) {
        return (a.effLine || 0) - (b.effLine || 0);
      });

      appState.activeCommentAnchorIndex = (appState.activeCommentAnchorIndex + delta + items.length) % items.length;
      var chosen = items[appState.activeCommentAnchorIndex];
      var tKey = (chosen.reloc && chosen.reloc.status === 'outdated')
        ? ('outdated:' + file.path)
        : threadKeyForTarget(file.path, chosen.effObj);
      appState.expandedThreads.add(tKey);
      if (chosen.effLine) {
        appState.expandedThreads.add('line:' + file.path + ':' + (chosen.effSide || 'after') + ':' + chosen.effLine);
      }
      if (!appState.fullContext) {
        file.hunks.forEach(function (h) {
          if (h.type === 'collapsed' && h.ops.some(function (o) { return commentsForUnifiedOp([chosen.effObj], o).length > 0; })) {
            appState.expandedHunks.add(file.path + ':' + h.id);
          }
        });
        file.splitHunks.forEach(function (h) {
          if (h.type === 'collapsed' && h.rows.some(function (r) {
            return (r.left && commentsForLine([chosen.effObj], 'before', r.left.oldLine).length > 0) ||
                   (r.right && commentsForLine([chosen.effObj], 'after', r.right.newLine).length > 0);
          })) {
            appState.expandedHunks.add(file.path + ':' + h.id);
          }
        });
      }
      if (file.isMarkdown) {
        var blks = MarkdownVisualDiff.diffMarkdownBlocks(file.oldText, file.newText, {
          docPath: file.path,
          beforeAssets: appState.beforeAssets,
          afterAssets: appState.afterAssets,
          sharedAssets: appState.sharedAssets
        });
        var mapped = mapCommentsToBlocks(blks, [chosen.effObj]);
        Object.keys(mapped).forEach(function (bIdx) {
          if (mapped[bIdx].length > 0) {
            tKey = 'blk:' + file.path + ':' + bIdx;
            appState.expandedThreads.add(tKey);
          }
        });
        if (!appState.fullContext) {
          MarkdownVisualDiff.buildVisualHunks(blks, 1).forEach(function (vh) {
            if (vh.type === 'collapsed' && vh.blocks.some(function (b) { return mapped[b.blockIndex] && mapped[b.blockIndex].length > 0; })) {
              appState.expandedHunks.add(file.path + ':' + vh.id);
            }
          });
        }
      }
      renderActiveFile();
      setTimeout(function () {
        var el = document.querySelector('#diff-scroll [data-thread-key="' + CSS.escape(tKey) + '"]') ||
          (chosen.effLine ? document.querySelector('#diff-scroll [data-new-line="' + chosen.effLine + '"], #diff-scroll [data-old-line="' + chosen.effLine + '"]') : null);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 30);
    }

    // Wire UI Events
    $('landing-theme-btn').addEventListener('click', toggleTheme);
    $('btn-theme').addEventListener('click', toggleTheme);

    $('landing-author-input').addEventListener('change', function (e) {
      feedbackMgr.setAuthor(e.target.value);
      syncAuthorUI();
    });

    $('btn-pick-bundle').addEventListener('click', function (e) {
      e.stopPropagation();
      pickReviewFolder();
    });
    $('hero-dropzone').addEventListener('click', pickReviewFolder);
    $('hero-dropzone').addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickReviewFolder(); }
    });
    $('hero-dropzone').addEventListener('dragover', function (e) {
      e.preventDefault();
      $('hero-dropzone').classList.add('drag-over');
    });
    $('hero-dropzone').addEventListener('dragleave', function () {
      $('hero-dropzone').classList.remove('drag-over');
    });
    $('hero-dropzone').addEventListener('drop', function (e) {
      e.preventDefault();
      $('hero-dropzone').classList.remove('drag-over');
      handleDropItems(e.dataTransfer);
    });

    $('input-bundle-dir').addEventListener('change', async function (e) {
      if (!e.target.files || e.target.files.length === 0) return;
      var entries = await FolderLoader.readFromFileList(e.target.files, false);
      loadBundleEntries(entries, null);
    });

    $('btn-single-draft').addEventListener('click', function () {
      var typedAuthor = $('landing-author-input').value.trim();
      if (typedAuthor) feedbackMgr.setAuthor(typedAuthor);
      $('input-single-draft-file').value = '';
      $('input-single-draft-file').click();
    });
    $('input-single-draft-file').addEventListener('change', async function (e) {
      var file = e.target.files && e.target.files[0];
      if (!file) return;
      var txt = await file.text();
      loadBundleEntries([{ relativePath: file.name, text: txt }], null);
    });

    $('btn-compare-two-files').addEventListener('click', function () {
      $('two-files-panel').classList.toggle('hidden');
    });
    $('btn-pick-two-before').addEventListener('click', function () {
      $('input-two-file-before').value = '';
      $('input-two-file-before').click();
    });
    $('btn-pick-two-after').addEventListener('click', function () {
      $('input-two-file-after').value = '';
      $('input-two-file-after').click();
    });
    $('input-two-file-before').addEventListener('change', async function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      appState.twoFileBefore = { name: f.name, text: await f.text() };
      $('two-files-before-lbl').textContent = 'Antes: ' + f.name;
      $('btn-run-two-files').disabled = !(appState.twoFileBefore && appState.twoFileAfter);
    });
    $('input-two-file-after').addEventListener('change', async function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      appState.twoFileAfter = { name: f.name, text: await f.text() };
      $('two-files-after-lbl').textContent = 'Después: ' + f.name;
      $('btn-run-two-files').disabled = !(appState.twoFileBefore && appState.twoFileAfter);
    });
    $('btn-run-two-files').addEventListener('click', function () {
      if (!appState.twoFileBefore || !appState.twoFileAfter) return;
      var typedAuthor = $('landing-author-input').value.trim();
      if (typedAuthor) {
        feedbackMgr.setAuthor(typedAuthor);
        syncAuthorUI();
      }
      activateLoadedData(FolderLoader.buildPairFromTwoFiles(appState.twoFileBefore, appState.twoFileAfter), null);
    });

    // Manual 2-folder / Ronda-2 loader
    function applyManualSelection(role, folderName, entries) {
      if (role === 'before') {
        var bMap = Object.create(null);
        var bAssets = Object.create(null);
        entries.forEach(function (it) {
          if (it.isAsset && it.dataUrl) bAssets[it.relativePath] = it.dataUrl;
          else if (FolderLoader.isSupportedTextFile(it.relativePath)) bMap[it.relativePath] = it.text;
        });
        appState.manualBeforeMap = bMap;
        appState.manualBeforeAssets = bAssets;
        appState.manualBeforeLabel = folderName || 'antes';
        $('drop-before-only').classList.add('loaded');
        var bImgCount = Object.keys(bAssets).length;
        $('before-only-status').textContent = (folderName ? folderName + ': ' : '') + Object.keys(bMap).length + ' archivos' + (bImgCount ? ' · ' + bImgCount + ' img' : '');
      } else if (role === 'after') {
        var aMap = Object.create(null);
        var aAssets = Object.create(null);
        entries.forEach(function (it) {
          if (it.isAsset && it.dataUrl) aAssets[it.relativePath] = it.dataUrl;
          else if (FolderLoader.isSupportedTextFile(it.relativePath)) aMap[it.relativePath] = it.text;
        });
        appState.manualAfterMap = aMap;
        appState.manualAfterAssets = aAssets;
        appState.manualAfterLabel = folderName || 'despues';
        $('drop-after-only').classList.add('loaded');
        var aImgCount = Object.keys(aAssets).length;
        $('after-only-status').textContent = (folderName ? folderName + ': ' : '') + Object.keys(aMap).length + ' archivos' + (aImgCount ? ' · ' + aImgCount + ' img' : '');
      } else if (role === 'feedback') {
        var fbList = [];
        entries.forEach(function (it) { if (/\.json$/i.test(it.relativePath)) fbList.push({ filename: it.relativePath, rawText: it.text }); });
        appState.manualFeedbackEntries = fbList;
        $('drop-feedback-only').classList.add('loaded');
        $('feedback-only-status').textContent = (folderName ? folderName + ': ' : '') + fbList.length + ' JSON cargados';
      }
      $('btn-start-manual-diff').disabled = !(appState.manualBeforeMap && appState.manualAfterMap);
    }

    async function readSingleDropFolder(dataTransfer) {
      var items = dataTransfer.items;
      if (items && items.length > 0 && typeof items[0].webkitGetAsEntry === 'function') {
        var firstEntry = items[0].webkitGetAsEntry();
        if (firstEntry && firstEntry.isDirectory) {
          var folderName = firstEntry.name;
          var rawEntries = await FolderLoader.readFromWebkitEntry(firstEntry, '');
          var prefix = folderName + '/';
          var stripped = rawEntries.map(function (it) {
            var rel = it.relativePath.indexOf(prefix) === 0 ? it.relativePath.slice(prefix.length) : it.relativePath;
            return {
              relativePath: rel,
              text: it.text,
              isAsset: Boolean(it.isAsset),
              dataUrl: it.dataUrl || null
            };
          });
          return { folderName: folderName, entries: stripped };
        }
      }
      var files = dataTransfer.files;
      if (files && files.length > 0) {
        var rel0 = FolderLoader.normalizePath(files[0].webkitRelativePath || '');
        var rootLbl = rel0.indexOf('/') !== -1 ? rel0.split('/')[0] : '';
        var listEntries = await FolderLoader.readFromFileList(files, Boolean(rootLbl));
        return { folderName: rootLbl, entries: listEntries };
      }
      return { folderName: '', entries: [] };
    }

    function wireManualDropzone(dropId, inputId, role) {
      var dz = $(dropId);
      var inp = $(inputId);
      if (!dz || !inp) return;
      dz.addEventListener('click', function () {
        inp.value = '';
        inp.click();
      });
      dz.addEventListener('dragover', function (e) {
        e.preventDefault();
        dz.classList.add('drag-over');
      });
      dz.addEventListener('dragleave', function () {
        dz.classList.remove('drag-over');
      });
      dz.addEventListener('drop', async function (e) {
        e.preventDefault();
        dz.classList.remove('drag-over');
        var dropped = await readSingleDropFolder(e.dataTransfer);
        if (dropped.entries.length > 0 || dropped.folderName) {
          applyManualSelection(role, dropped.folderName, dropped.entries);
        }
      });
      inp.addEventListener('change', async function (e) {
        var files = e.target.files;
        if (!files || files.length === 0) return;
        var rel0 = FolderLoader.normalizePath(files[0].webkitRelativePath || '');
        var folderName = rel0.indexOf('/') !== -1 ? rel0.split('/')[0] : '';
        var entries = await FolderLoader.readFromFileList(files, true);
        applyManualSelection(role, folderName, entries);
      });
    }

    wireManualDropzone('drop-before-only', 'input-before-dir', 'before');
    wireManualDropzone('drop-after-only', 'input-after-dir', 'after');
    wireManualDropzone('drop-feedback-only', 'input-feedback-dir', 'feedback');

    $('btn-start-manual-diff').addEventListener('click', function () {
      var typedAuthor = $('landing-author-input').value.trim();
      if (typedAuthor) {
        feedbackMgr.setAuthor(typedAuthor);
        syncAuthorUI();
      }
      appState.beforeMap = appState.manualBeforeMap;
      appState.afterMap = appState.manualAfterMap;
      appState.beforeAssets = appState.manualBeforeAssets || Object.create(null);
      appState.afterAssets = appState.manualAfterAssets || Object.create(null);
      appState.sharedAssets = Object.create(null);
      appState.beforeLabel = appState.manualBeforeLabel || 'antes';
      appState.afterLabel = appState.manualAfterLabel || 'despues';
      appState.rootDirHandle = null;
      appState.loadMode = 'bundle';
      appState.isSnapshotMode = false;
      appState.rootName = appState.beforeLabel + ' → ' + appState.afterLabel;
      appState.reportMeta = { title: appState.rootName };
      appState.expandedHunks.clear();
      appState.expandedThreads.clear();
      appState.openComposer = null;
      appState.editingCommentId = null;
      appState.replyingToId = null;

      feedbackMgr.setStorageKey(FeedbackManager.computeScopeKey(appState.rootName, appState.beforeMap, appState.afterMap));
      feedbackMgr.clearAll();
      if (appState.manualFeedbackEntries && appState.manualFeedbackEntries.length > 0) {
        var payloads = appState.manualFeedbackEntries.map(function (it) {
          return { filename: it.filename, data: it.rawText };
        });
        var res = feedbackMgr.importFeedbackPayloads(payloads);
        if (res.importedFiles > 0) {
          showToast('Cargados ' + res.importedFiles + ' ficheros de feedback (' + res.addedComments + ' comentarios).');
        }
      }

      $('landing-view').classList.add('hidden');
      $('workspace-view').classList.remove('hidden');
      $('snapshot-banner').classList.add('hidden');
      $('draft-mode-pill').classList.add('hidden');
      $('topbar-title').textContent = appState.rootName;
      $('btn-reload-feedback').classList.add('hidden');
      recomputeAndRender(false);
      autoRefreshCtrl.sync(false);
    });

    // Workspace controls
    $('btn-toggle-sidebar').addEventListener('click', function () {
      $('sidebar').classList.toggle('collapsed');
    });

    document.querySelectorAll('.segmented button[data-view]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        document.querySelectorAll('.segmented button[data-view]').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        appState.viewMode = btn.dataset.view;
        appState.openComposer = null;
        renderActiveFile();
      });
    });

    document.querySelectorAll('#visual-submode-toggle button[data-visual-mode]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        document.querySelectorAll('#visual-submode-toggle button[data-visual-mode]').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        appState.visualMode = btn.dataset.visualMode === 'clean' ? 'clean' : 'diff';
        renderActiveFile();
      });
    });

    document.querySelectorAll('.segmented button[data-context]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        document.querySelectorAll('.segmented button[data-context]').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        appState.fullContext = btn.dataset.context === 'full';
        renderActiveFile();
      });
    });
    $('chk-ignore-ws').addEventListener('change', function (e) {
      appState.ignoreWhitespace = e.target.checked;
      recomputeAndRender(true);
    });
    $('chk-include-other').addEventListener('change', function (e) {
      appState.includeNonMd = e.target.checked;
      recomputeAndRender(true);
    });

    $('file-search').addEventListener('input', function (e) {
      appState.searchQuery = e.target.value;
      renderSidebar();
    });

    document.querySelectorAll('#status-filter-chips .chip-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        document.querySelectorAll('#status-filter-chips .chip-btn').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        appState.filterStatus = btn.dataset.filter;
        renderSidebar();
      });
    });

    $('chk-file-reviewed').addEventListener('change', function (e) {
      if (!appState.activePath) return;
      feedbackMgr.toggleReviewed(appState.activePath, e.target.checked);
      renderSidebar();
      syncDirtyUI();
    });

    $('btn-add-file-comment').addEventListener('click', function () {
      openComposerFor({ scope: 'file', side: null, lineNumber: null, blockIndex: null, excerpt: '' });
    });

    $('btn-prev-change').addEventListener('click', function () { navigateChange(-1); });
    $('btn-next-change').addEventListener('click', function () { navigateChange(1); });
    $('btn-prev-comment').addEventListener('click', function () { navigateOpenComment(-1); });
    $('btn-next-comment').addEventListener('click', function () { navigateOpenComment(1); });

    document.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') {
        if (appState.comparison) { e.preventDefault(); saveFeedbackAction(); }
      }
      if (e.altKey && e.shiftKey && e.key === 'ArrowUp') { e.preventDefault(); navigateOpenComment(-1); return; }
      if (e.altKey && e.shiftKey && e.key === 'ArrowDown') { e.preventDefault(); navigateOpenComment(1); return; }
      if (e.altKey && e.key === 'ArrowUp') { e.preventDefault(); navigateChange(-1); }
      if (e.altKey && e.key === 'ArrowDown') { e.preventDefault(); navigateChange(1); }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        if (appState.comparison) { e.preventDefault(); openContentSearchModal(); }
      }
      if (e.key === 'Escape') {
        $('modal-content-search').classList.add('hidden');
        $('modal-status-summary').classList.add('hidden');
        $('modal-snapshot').classList.add('hidden');
        $('modal-author').classList.add('hidden');
        $('modal-ai-export').classList.add('hidden');
        $('modal-image-lightbox').classList.add('hidden');
        hideSelectionPopover();
      }
    });

    // Inline selection popover for Visual Markdown
    var pendingSelectionTarget = null;
    function hideSelectionPopover() {
      pendingSelectionTarget = null;
      $('selection-popover').classList.add('hidden');
    }

    function findAncestorWithClass(node, clsName, stopAt) {
      var cur = node && node.nodeType === 3 ? node.parentNode : node;
      while (cur && cur !== stopAt) {
        if (cur.nodeType === 1 && cur.classList && cur.classList.contains(clsName)) return cur;
        cur = cur.parentNode;
      }
      return null;
    }

    function isInsideTag(node, tagName, stopAt) {
      var cur = node && node.nodeType === 3 ? node.parentNode : node;
      while (cur && cur !== stopAt) {
        if (cur.nodeType === 1 && cur.tagName === tagName) return true;
        cur = cur.parentNode;
      }
      return false;
    }

    function resolveSelectionLineNumber(fileObj, side, startLine, endLine, selectedText) {
      if (!fileObj || !startLine) return startLine || 1;
      var raw = side === 'before' ? fileObj.oldText : fileObj.newText;
      var lines = DiffEngine.normalizeLineEndings(raw).split('\n');
      var qLow = selectedText.toLowerCase();
      var fromIdx = Math.max(0, startLine - 1);
      var toIdx = Math.min(lines.length - 1, (endLine || startLine) - 1);
      for (var i = fromIdx; i <= toIdx; i++) {
        var stripped = lines[i].replace(/[`*_~]/g, '').toLowerCase();
        if (lines[i].toLowerCase().indexOf(qLow) !== -1 || stripped.indexOf(qLow) !== -1) {
          return i + 1;
        }
      }
      return startLine;
    }

    function handleVisualTextSelection() {
      if (appState.viewMode !== 'visual' || !appState.comparison || !appState.activePath) {
        hideSelectionPopover();
        return;
      }
      var sel = window.getSelection ? window.getSelection() : null;
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        hideSelectionPopover();
        return;
      }
      var range = sel.getRangeAt(0);
      var scrollEl = $('diff-scroll');
      if (!scrollEl.contains(range.startContainer) || !scrollEl.contains(range.endContainer)) {
        hideSelectionPopover();
        return;
      }
      var blkA = findAncestorWithClass(range.startContainer, 'md-block-content', scrollEl);
      var blkB = findAncestorWithClass(range.endContainer, 'md-block-content', scrollEl);
      if (!blkA || blkA !== blkB) {
        hideSelectionPopover();
        return;
      }
      var blkStatus = blkA.getAttribute('data-block-status') || 'equal';
      if (blkStatus !== 'deleted' && (isInsideTag(range.startContainer, 'DEL', blkA) || isInsideTag(range.endContainer, 'DEL', blkA))) {
        hideSelectionPopover();
        return;
      }
      var exact = sel.toString().replace(/\s+/g, ' ').trim();
      if (exact.length < 2 || exact.length > 300) {
        hideSelectionPopover();
        return;
      }

      var blockIdx = Number(blkA.getAttribute('data-block-index'));
      var side = blkA.getAttribute('data-block-side') || 'after';
      var rangeAttr = (blkA.getAttribute('data-line-range') || '1:1').split(':');
      var startLn = Number(rangeAttr[0]) || 1;
      var endLn = Number(rangeAttr[1]) || startLn;

      var nodes = collectSelectableTextNodes(blkA, blkStatus !== 'deleted');
      var full = '';
      var startChar = -1;
      for (var i = 0; i < nodes.length; i++) {
        if (nodes[i] === range.startContainer) {
          startChar = full.length + range.startOffset;
        }
        full += nodes[i].nodeValue;
      }
      if (startChar === -1) {
        startChar = full.toLowerCase().indexOf(exact.toLowerCase());
      }
      var prefix = startChar > 0 ? full.slice(Math.max(0, startChar - 32), startChar) : '';
      var suffix = startChar >= 0 ? full.slice(startChar + exact.length, startChar + exact.length + 32) : '';

      var activeF = appState.comparison.files.find(function (f) { return f.path === appState.activePath; });
      var resolvedLn = resolveSelectionLineNumber(activeF, side, startLn, endLn, exact);

      pendingSelectionTarget = {
        scope: 'block',
        side: side,
        lineNumber: resolvedLn,
        blockIndex: blockIdx,
        excerpt: exact.slice(0, 180),
        selectedText: exact,
        quote: { exact: exact, prefix: prefix, suffix: suffix }
      };

      var rect = range.getBoundingClientRect();
      var pop = $('selection-popover');
      pop.classList.remove('hidden');
      var topPx = Math.max(8, rect.top - 42);
      var leftPx = Math.min(window.innerWidth - 270, Math.max(8, rect.left));
      pop.style.top = topPx + 'px';
      pop.style.left = leftPx + 'px';
    }

    $('diff-scroll').addEventListener('mouseup', function () {
      setTimeout(handleVisualTextSelection, 10);
    });
    $('diff-scroll').addEventListener('keyup', function (e) {
      if (e.shiftKey) setTimeout(handleVisualTextSelection, 10);
    });
    $('diff-scroll').addEventListener('scroll', hideSelectionPopover);
    document.addEventListener('mousedown', function (e) {
      var pop = $('selection-popover');
      if (!pop.classList.contains('hidden') && !pop.contains(e.target) && !$('diff-scroll').contains(e.target)) {
        hideSelectionPopover();
      }
    });

    function openFromSelection(suggestMode) {
      if (!pendingSelectionTarget) return;
      var tgt = Object.assign({}, pendingSelectionTarget, { initialSuggestMode: Boolean(suggestMode) });
      if (window.getSelection) {
        try { window.getSelection().removeAllRanges(); } catch (err) {}
      }
      hideSelectionPopover();
      openComposerFor(tgt);
    }
    $('btn-sel-comment').addEventListener('click', function () { openFromSelection(false); });
    $('btn-sel-suggest').addEventListener('click', function () { openFromSelection(true); });

    // Image Lightbox
    $('diff-scroll').addEventListener('click', function (e) {
      var img = e.target && e.target.closest ? e.target.closest('img.md-inline-img') : null;
      if (!img) return;
      e.preventDefault();
      e.stopPropagation();
      $('lightbox-img').src = img.src;
      $('lightbox-img').alt = img.alt || '';
      $('lightbox-caption').textContent = img.getAttribute('data-img-path') || img.alt || 'Vista previa de imagen';
      $('modal-image-lightbox').classList.remove('hidden');
    });
    $('btn-close-lightbox').addEventListener('click', function () { $('modal-image-lightbox').classList.add('hidden'); });
    $('modal-image-lightbox').addEventListener('click', function (e) {
      if (e.target === $('modal-image-lightbox')) $('modal-image-lightbox').classList.add('hidden');
    });

    // Global Content Search Modal
    function highlightSearchTerm(text, query) {
      var raw = String(text || '');
      var q = String(query || '').trim();
      if (!q) return MarkdownVisualDiff.escapeHtml(raw);
      var qNorm = FolderLoader.stripAccents(q);
      // Simple case-insensitive match first; fallback to accent-normalized char scan
      var lowerRaw = raw.toLowerCase();
      var lowerQ = q.toLowerCase();
      var idx = lowerRaw.indexOf(lowerQ);
      if (idx !== -1) {
        var out = '';
        var pos = 0;
        while (idx !== -1) {
          out += MarkdownVisualDiff.escapeHtml(raw.slice(pos, idx));
          out += '<mark class="search-hit">' + MarkdownVisualDiff.escapeHtml(raw.slice(idx, idx + q.length)) + '</mark>';
          pos = idx + q.length;
          idx = lowerRaw.indexOf(lowerQ, pos);
        }
        return out + MarkdownVisualDiff.escapeHtml(raw.slice(pos));
      }
      if (FolderLoader.stripAccents(raw).indexOf(qNorm) !== -1) {
        return '<mark class="search-hit">' + MarkdownVisualDiff.escapeHtml(raw) + '</mark>';
      }
      return MarkdownVisualDiff.escapeHtml(raw);
    }

    function renderContentSearchResults() {
      var q = $('content-search-input').value.trim();
      var changedOnly = $('chk-search-changed-only').checked;
      var statsEl = $('content-search-stats');
      var resEl = $('content-search-results');
      resEl.innerHTML = '';

      if (!appState.comparison || q.length < 2) {
        statsEl.textContent = 'Escribe al menos 2 caracteres para buscar en todos los documentos.';
        return;
      }

      var result = FolderLoader.searchContent(appState.comparison.files, q, { changedOnly: changedOnly });
      statsEl.textContent = result.totalMatches + ' coincidencias en ' + result.totalFilesMatched + ' archivos (' + result.totalChangedMatches + ' en líneas modificadas).';

      if (result.groups.length === 0) {
        resEl.innerHTML = '<div class="empty-state" style="padding:28px;">No se encontraron coincidencias para "' + MarkdownVisualDiff.escapeHtml(q) + '".</div>';
        return;
      }

      var statusLabels = { modified: 'Modificado', added: 'Añadido', deleted: 'Eliminado', unchanged: 'Sin cambios' };

      result.groups.forEach(function (grp) {
        var card = document.createElement('div');
        card.className = 'search-result-group';
        var hdr = document.createElement('div');
        hdr.className = 'search-result-header';
        hdr.innerHTML = '<span>📄 ' + MarkdownVisualDiff.escapeHtml(grp.path) + ' <span style="font-weight:400;color:var(--text-muted);">(' + (statusLabels[grp.status] || grp.status) + ')</span></span>' +
          '<span>' + grp.totalMatches + (grp.changedMatches ? ' · ' + grp.changedMatches + ' con cambios' : '') + '</span>';
        card.appendChild(hdr);

        grp.matches.slice(0, 40).forEach(function (m) {
          var row = document.createElement('div');
          row.className = 'search-result-row' + (m.type === 'insert' ? ' sr-add' : m.type === 'delete' ? ' sr-del' : '');
          var lnLabel = m.newLine != null ? 'L' + m.newLine : 'L' + m.oldLine;
          var sign = m.type === 'insert' ? '+' : m.type === 'delete' ? '-' : ' ';
          row.innerHTML =
            '<span style="min-width:46px;color:var(--text-subtle);">' + lnLabel + ' ' + sign + '</span>' +
            '<span style="flex:1;white-space:pre-wrap;word-break:break-word;">' + highlightSearchTerm(m.text, q) + '</span>';

          row.addEventListener('click', function () {
            $('modal-content-search').classList.add('hidden');
            appState.activePath = grp.path;
            // Expand collapsed hunk if needed
            var targetF = appState.comparison.files.find(function (f) { return f.path === grp.path; });
            if (targetF && !appState.fullContext) {
              targetF.hunks.forEach(function (h) {
                if (h.type === 'collapsed' && h.ops.some(function (o) {
                  return (m.newLine != null && o.newLine === m.newLine) || (m.oldLine != null && o.oldLine === m.oldLine);
                })) {
                  appState.expandedHunks.add(grp.path + ':' + h.id);
                }
              });
              targetF.splitHunks.forEach(function (h) {
                if (h.type === 'collapsed' && h.rows.some(function (r) {
                  return (m.newLine != null && r.right && r.right.newLine === m.newLine) || (m.oldLine != null && r.left && r.left.oldLine === m.oldLine);
                })) {
                  appState.expandedHunks.add(grp.path + ':' + h.id);
                }
              });
            }
            renderSidebar();
            renderActiveFile();
            setTimeout(function () {
              var sel = m.newLine != null
                ? '#diff-scroll tr[data-new-line="' + m.newLine + '"]'
                : '#diff-scroll tr[data-old-line="' + m.oldLine + '"]';
              var el = document.querySelector(sel);
              if (!el) {
                var targetLn = m.newLine != null ? m.newLine : m.oldLine;
                var blks = Array.from(document.querySelectorAll('#diff-scroll .md-block-wrap[data-line-range]'));
                el = blks.find(function (b) {
                  var parts = b.getAttribute('data-line-range').split(':');
                  return targetLn >= Number(parts[0]) && targetLn <= Number(parts[1]);
                });
              }
              if (el) {
                el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                el.classList.remove('flash-highlight');
                void el.offsetWidth;
                el.classList.add('flash-highlight');
              }
            }, 30);
          });
          card.appendChild(row);
        });
        resEl.appendChild(card);
      });
    }

    function openContentSearchModal() {
      $('modal-content-search').classList.remove('hidden');
      renderContentSearchResults();
      setTimeout(function () { $('content-search-input').focus(); $('content-search-input').select(); }, 30);
    }

    $('btn-content-search').addEventListener('click', openContentSearchModal);
    $('btn-close-content-search').addEventListener('click', function () { $('modal-content-search').classList.add('hidden'); });
    $('content-search-input').addEventListener('input', renderContentSearchResults);
    $('chk-search-changed-only').addEventListener('change', renderContentSearchResults);

    // Status Summary Modal (Traffic light + CSV / Markdown export)
    var lastSummaryData = null;
    function openStatusSummaryModal() {
      if (!appState.comparison) return;
      lastSummaryData = feedbackMgr.buildStatusSummary(appState.comparison.files, appState.reportMeta || {});
      var t = lastSummaryData.totals;

      $('summary-kpi-grid').innerHTML =
        '<div class="kpi-card"><div class="kpi-value">' + t.totalFiles + '</div><div class="kpi-label">Documentos totales</div></div>' +
        '<div class="kpi-card"><div class="kpi-value" style="color:var(--add-text);">🟢 ' + t.readyFiles + '</div><div class="kpi-label">Listos (sin bloqueantes/dudas)</div></div>' +
        '<div class="kpi-card"><div class="kpi-value" style="color:var(--del-text);">🔴 ' + t.blockerFiles + '</div><div class="kpi-label">Con bloqueantes</div></div>' +
        '<div class="kpi-card"><div class="kpi-value">💬 ' + t.totalComments + '</div><div class="kpi-label">' + t.uniqueReviewers.length + ' participante(s)</div></div>';

      var tbody = $('summary-table-body');
      tbody.innerHTML = '';
      var statusMap = { modified: 'Modificado', renamed: 'Renombrado', added: 'Añadido', deleted: 'Eliminado', unchanged: 'Sin cambios' };

      lastSummaryData.rows.forEach(function (r) {
        var tr = document.createElement('tr');
        tr.title = 'Clic para abrir ' + r.path;
        tr.innerHTML =
          '<td><strong>' + r.semaphore.icon + ' ' + r.semaphore.label + '</strong></td>' +
          '<td style="font-family:var(--font-mono);font-size:12px;">' + MarkdownVisualDiff.escapeHtml(r.path) + '</td>' +
          '<td>' + (statusMap[r.status] || r.status) + '</td>' +
          '<td>' + (r.reviewers.length ? MarkdownVisualDiff.escapeHtml(r.reviewers.join(', ')) : '<span style="color:var(--text-subtle);">Pendiente</span>') + '</td>' +
          '<td>' + (r.counts.blocker ? '<span class="cat-badge cat-blocker">' + r.counts.blocker + '</span>' : '0') + '</td>' +
          '<td>' + (r.counts.question ? '<span class="cat-badge cat-question">' + r.counts.question + '</span>' : '0') + '</td>' +
          '<td>' + r.counts.suggestion + '</td>' +
          '<td>' + r.counts.approval + '</td>' +
          '<td>' + (r.counts.resolved ? '<span class="resolved-badge">' + r.counts.resolved + '</span>' : '0') + '</td>';

        tr.addEventListener('click', function () {
          $('modal-status-summary').classList.add('hidden');
          appState.activePath = r.path;
          renderSidebar();
          renderActiveFile();
        });
        tbody.appendChild(tr);
      });

      $('modal-status-summary').classList.remove('hidden');
    }

    $('btn-status-summary').addEventListener('click', openStatusSummaryModal);
    $('btn-close-summary').addEventListener('click', function () { $('modal-status-summary').classList.add('hidden'); });
    $('btn-close-summary-footer').addEventListener('click', function () { $('modal-status-summary').classList.add('hidden'); });

    $('btn-summary-csv').addEventListener('click', function () {
      if (!lastSummaryData) return;
      var csv = FeedbackManager.exportStatusSummaryCsv(lastSummaryData);
      var dateStr = new Date().toISOString().slice(0, 10);
      downloadTextFile('resumen_revision_' + dateStr + '.csv', csv, 'text/csv;charset=utf-8');
      showToast('Resumen CSV exportado para Excel.');
    });

    $('btn-summary-copy-md').addEventListener('click', function () {
      if (!lastSummaryData) return;
      var md = FeedbackManager.exportStatusSummaryMarkdown(lastSummaryData, feedbackMgr.getComments(), feedbackMgr.isCommentResolved);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(md).then(function () {
          showToast('Acta de revisión copiada en Markdown.');
        }).catch(function () {
          downloadTextFile('acta_revision.md', md, 'text/markdown;charset=utf-8');
        });
      } else {
        downloadTextFile('acta_revision.md', md, 'text/markdown;charset=utf-8');
      }
    });

    $('btn-summary-download-md').addEventListener('click', function () {
      if (!lastSummaryData) return;
      var md = FeedbackManager.exportStatusSummaryMarkdown(lastSummaryData, feedbackMgr.getComments(), feedbackMgr.isCommentResolved);
      var dateStr = new Date().toISOString().slice(0, 10);
      downloadTextFile('acta_revision_' + dateStr + '.md', md, 'text/markdown;charset=utf-8');
    });

    // AI Revision Export Modal
    function refreshAiExportPreview() {
      var fmt = $('sel-ai-format').value;
      var onlyOpen = $('chk-ai-only-open').checked;
      $('chk-ai-include-protocol').disabled = fmt !== 'markdown';
      $('chk-ai-include-approvals').disabled = fmt === 'unified_diff' || fmt === 'criticmarkup';
      if (fmt === 'criticmarkup') {
        var activeF = appState.comparison && appState.comparison.files.find(function (f) { return f.path === appState.activePath; });
        if (!activeF) {
          $('ai-export-preview').value = 'Selecciona un archivo en el panel izquierdo para exportarlo en CriticMarkup.';
          return;
        }
        var fComments = getCommentsForComparisonFile(activeF, { onlyRoot: true });
        var rMap = CommentRelocator.relocateCommentsForFile(fComments, activeF);
        $('ai-export-preview').value = FeedbackManager.exportCriticMarkup(activeF, fComments, rMap, {
          onlyOpen: onlyOpen,
          isResolvedFn: feedbackMgr.isCommentResolved
        });
        return;
      }
      if (fmt === 'unified_diff') {
        var files = (appState.comparison ? appState.comparison.files : []).filter(function (f) { return f.status !== 'unchanged'; });
        var patches = files.map(function (f) { return DiffEngine.exportUnifiedDiff(f); }).filter(Boolean);
        $('ai-export-preview').value = patches.length > 0 ? patches.join('\n\n') : '# No hay diferencias que exportar.';
        return;
      }
      var normFmt = fmt === 'json' ? 'json' : 'markdown';
      $('ai-export-preview').value = feedbackMgr.exportAiRevisionPack({
        onlyOpen: onlyOpen,
        includeApprovals: $('chk-ai-include-approvals').checked,
        includeProtocol: $('chk-ai-include-protocol').checked,
        format: normFmt,
        reportMeta: appState.reportMeta || {}
      });
    }

    function openAiExportModal() {
      refreshAiExportPreview();
      $('modal-ai-export').classList.remove('hidden');
    }

    $('btn-open-ai-export').addEventListener('click', openAiExportModal);
    $('btn-summary-ai-export').addEventListener('click', function () {
      $('modal-status-summary').classList.add('hidden');
      openAiExportModal();
    });
    $('chk-ai-only-open').addEventListener('change', refreshAiExportPreview);
    $('chk-ai-include-approvals').addEventListener('change', refreshAiExportPreview);
    $('chk-ai-include-protocol').addEventListener('change', refreshAiExportPreview);
    $('sel-ai-format').addEventListener('change', refreshAiExportPreview);
    $('btn-close-ai-export').addEventListener('click', function () { $('modal-ai-export').classList.add('hidden'); });
    $('btn-close-ai-export-footer').addEventListener('click', function () { $('modal-ai-export').classList.add('hidden'); });

    function getAiExportFileSpec() {
      var fmt = $('sel-ai-format').value;
      if (fmt === 'json') return { ext: 'json', mime: 'application/json;charset=utf-8' };
      if (fmt === 'criticmarkup') return { ext: 'critic.md', mime: 'text/markdown;charset=utf-8' };
      if (fmt === 'unified_diff') return { ext: 'diff', mime: 'text/plain;charset=utf-8' };
      return { ext: 'md', mime: 'text/markdown;charset=utf-8' };
    }

    $('btn-ai-copy').addEventListener('click', function () {
      var txt = $('ai-export-preview').value;
      var spec = getAiExportFileSpec();
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(function () {
          showToast('Paquete de revisión IA copiado al portapapeles.');
        }).catch(function () {
          downloadTextFile('revision_ia.' + spec.ext, txt, spec.mime);
        });
      } else {
        downloadTextFile('revision_ia.' + spec.ext, txt, spec.mime);
      }
    });

    $('btn-ai-download').addEventListener('click', function () {
      var txt = $('ai-export-preview').value;
      var spec = getAiExportFileSpec();
      var dateStr = new Date().toISOString().slice(0, 10);
      downloadTextFile('revision_ia_' + dateStr + '.' + spec.ext, txt, spec.mime);
    });

    // Comments drawer & Import/Export
    $('btn-open-comments').addEventListener('click', function () {
      $('comments-drawer').classList.toggle('hidden');
      renderDrawerComments();
    });
    $('btn-close-drawer').addEventListener('click', function () {
      $('comments-drawer').classList.add('hidden');
    });
    $('btn-filter-my-comments').addEventListener('click', function () {
      if (!appState.onlyMyComments && !feedbackMgr.getAuthor()) {
        ensureAuthorName(function () {
          appState.onlyMyComments = true;
          renderDrawerComments();
        });
        return;
      }
      appState.onlyMyComments = !appState.onlyMyComments;
      renderDrawerComments();
    });
    $('btn-filter-pending-comments').addEventListener('click', function () {
      appState.onlyPendingComments = !appState.onlyPendingComments;
      renderDrawerComments();
    });
    $('filter-comment-author').addEventListener('change', renderDrawerComments);
    $('filter-comment-category').addEventListener('change', renderDrawerComments);

    $('btn-import-feedback').addEventListener('click', function () {
      $('input-feedback-files').value = '';
      $('input-feedback-files').click();
    });
    $('input-feedback-files').addEventListener('change', async function (e) {
      var files = e.target.files;
      if (!files || files.length === 0) return;
      var payloads = [];
      for (var i = 0; i < files.length; i++) {
        payloads.push({ filename: files[i].name, data: await files[i].text() });
      }
      var res = feedbackMgr.importFeedbackPayloads(payloads);
      renderSidebar();
      renderActiveFile();
      renderDrawerComments();
      syncDirtyUI();
      showToast('Importados ' + res.importedFiles + ' ficheros (' + res.addedComments + ' nuevos, ' + res.skippedInvalid + ' omitidos).');
    });

    $('btn-refresh-feedback').addEventListener('click', function () {
      refreshFeedbackFromDisk({ silentIfNoChanges: false });
    });
    $('btn-reload-feedback').addEventListener('click', function () {
      refreshFeedbackFromDisk({ silentIfNoChanges: false });
    });
    $('chk-auto-refresh').addEventListener('change', function (e) {
      var st = autoRefreshCtrl.setEnabled(e.target.checked);
      if (st.enabled) {
        showAutoRefreshNotification({
          variant: 'info',
          title: '🔄 Auto-refresco activado',
          message: 'Buscando nuevos comentarios en feedback/ cada ' + st.intervalSec + ' s.',
          durationMs: 4500
        });
      } else {
        showAutoRefreshNotification({
          variant: 'info',
          title: '⏸️ Auto-refresco desactivado',
          message: 'Pulsa "🔄 Refrescar" cuando quieras buscar novedades.',
          durationMs: 3500
        });
      }
    });
    $('input-auto-refresh-sec').addEventListener('change', function (e) {
      var normalized = autoRefreshCtrl.setIntervalSec(e.target.value);
      e.target.value = String(normalized);
      if (autoRefreshCtrl.getState().enabled) {
        showAutoRefreshNotification({
          variant: 'info',
          title: '🔄 Intervalo actualizado',
          message: 'Se comprobará feedback/ cada ' + normalized + ' s.',
          durationMs: 4000
        });
      }
    });
    $('input-auto-refresh-sec').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        var normalized = autoRefreshCtrl.setIntervalSec(e.target.value);
        e.target.value = String(normalized);
        e.target.blur();
        if (autoRefreshCtrl.getState().enabled) {
          showAutoRefreshNotification({
            variant: 'info',
            title: '🔄 Intervalo actualizado',
            message: 'Se comprobará feedback/ cada ' + normalized + ' s.',
            durationMs: 4000
          });
        }
      }
    });
    document.addEventListener('visibilitychange', function () {
      autoRefreshCtrl.setPaused(Boolean(document.hidden));
    });
    function expandAllCommentsForActiveFile() {
      if (!appState.activePath) return;
      var path = appState.activePath;
      var activeF = appState.comparison && appState.comparison.files.find(function (f) { return f.path === path; });
      var rootComments = activeF ? getCommentsForComparisonFile(activeF, { onlyRoot: true }) : feedbackMgr.getComments({ file: path, onlyRoot: true });
      var relocMap = activeF ? CommentRelocator.relocateCommentsForFile(rootComments, activeF) : {};
      var effComments = rootComments.map(function (c) {
        var r = relocMap[c.id];
        return (!r || c.scope === 'file') ? c : Object.assign({}, c, { side: r.side, lineNumber: r.lineNumber, _relocStatus: r.status });
      });

      effComments.forEach(function (c) {
        if (c._relocStatus === 'outdated') {
          appState.expandedThreads.add('outdated:' + path);
          return;
        }
        appState.expandedThreads.add(threadKeyForTarget(path, c));
        if (c.lineNumber) {
          appState.expandedThreads.add('line:' + path + ':before:' + c.lineNumber);
          appState.expandedThreads.add('line:' + path + ':after:' + c.lineNumber);
        }
      });
      if (activeF) {
        if (!appState.fullContext) {
          activeF.hunks.forEach(function (h) {
            if (h.type === 'collapsed' && h.ops.some(function (o) { return commentsForUnifiedOp(effComments, o).length > 0; })) {
              appState.expandedHunks.add(path + ':' + h.id);
            }
          });
          activeF.splitHunks.forEach(function (h) {
            if (h.type === 'collapsed' && h.rows.some(function (r) {
              return (r.left && commentsForLine(effComments, 'before', r.left.oldLine).length > 0) ||
                     (r.right && commentsForLine(effComments, 'after', r.right.newLine).length > 0);
            })) {
              appState.expandedHunks.add(path + ':' + h.id);
            }
          });
        }
        if (activeF.isMarkdown) {
          var blks = MarkdownVisualDiff.diffMarkdownBlocks(activeF.oldText, activeF.newText, {
            docPath: activeF.path,
            beforeAssets: appState.beforeAssets,
            afterAssets: appState.afterAssets,
            sharedAssets: appState.sharedAssets
          });
          var mappedAll = mapCommentsToBlocks(blks, effComments);
          Object.keys(mappedAll).forEach(function (bIdx) {
            if (mappedAll[bIdx].length > 0) appState.expandedThreads.add('blk:' + path + ':' + bIdx);
          });
          if (!appState.fullContext) {
            MarkdownVisualDiff.buildVisualHunks(blks, 1).forEach(function (vh) {
              if (vh.type === 'collapsed' && vh.blocks.some(function (b) { return mappedAll[b.blockIndex] && mappedAll[b.blockIndex].length > 0; })) {
                appState.expandedHunks.add(path + ':' + vh.id);
              }
            });
          }
        }
      }
      renderActiveFilePreservingScroll();
    }

    function collapseAllCommentsForActiveFile() {
      if (!appState.activePath) return;
      var path = appState.activePath;
      Array.from(appState.expandedThreads).forEach(function (k) {
        if (k === 'file:' + path || k === 'outdated:' + path || k.indexOf('blk:' + path + ':') === 0 || k.indexOf('line:' + path + ':') === 0) {
          appState.expandedThreads.delete(k);
        }
      });
      appState.openComposer = null;
      appState.editingCommentId = null;
      appState.replyingToId = null;
      renderActiveFilePreservingScroll();
    }

    $('btn-expand-all-comments').addEventListener('click', expandAllCommentsForActiveFile);
    $('btn-collapse-all-comments').addEventListener('click', collapseAllCommentsForActiveFile);
    $('btn-drawer-expand-comments').addEventListener('click', expandAllCommentsForActiveFile);
    $('btn-drawer-collapse-comments').addEventListener('click', collapseAllCommentsForActiveFile);

    $('btn-copy-md-summary').addEventListener('click', function () {
      var md = feedbackMgr.exportMarkdownSummary({ reportMeta: appState.reportMeta || {} });
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(md).then(function () {
          showToast('Resumen Markdown copiado al portapapeles.');
        }).catch(function () {
          downloadTextFile('resumen_feedback.md', md, 'text/markdown;charset=utf-8');
        });
      } else {
        downloadTextFile('resumen_feedback.md', md, 'text/markdown;charset=utf-8');
      }
    });

    $('btn-save-feedback').addEventListener('click', saveFeedbackAction);

    // Author Modal
    $('btn-edit-author').addEventListener('click', function () { openAuthorModal(null); });
    $('btn-cancel-author').addEventListener('click', function () {
      pendingAuthorCallback = null;
      $('modal-author').classList.add('hidden');
    });
    $('btn-save-author').addEventListener('click', function () {
      var val = $('modal-author-input').value.trim();
      if (!val) return;
      feedbackMgr.setAuthor(val);
      syncAuthorUI();
      $('modal-author').classList.add('hidden');
      if (pendingAuthorCallback) {
        var cb = pendingAuthorCallback;
        pendingAuthorCallback = null;
        cb(val);
      }
    });

    // Snapshot Export Modal
    $('btn-export-snapshot').addEventListener('click', function () {
      $('snap-title').value = (appState.reportMeta && appState.reportMeta.title) || 'Informe de Cambios Documentales';
      $('modal-snapshot').classList.remove('hidden');
    });
    $('btn-cancel-snapshot').addEventListener('click', function () {
      $('modal-snapshot').classList.add('hidden');
    });
    $('btn-confirm-snapshot').addEventListener('click', function () {
      var title = $('snap-title').value.trim() || 'Informe de Cambios Documentales';
      var note = $('snap-note').value.trim();
      var includeComments = $('snap-include-comments').checked;
      var nowIso = new Date().toISOString();

      var snap = {
        schemaVersion: '1.0',
        generatedAt: nowIso,
        reportMeta: { title: title, note: note },
        beforeLabel: appState.beforeLabel,
        afterLabel: appState.afterLabel,
        beforeMap: appState.beforeMap,
        afterMap: appState.afterMap,
        beforeAssets: appState.beforeAssets || {},
        afterAssets: appState.afterAssets || {},
        sharedAssets: appState.sharedAssets || {},
        feedback: includeComments ? feedbackMgr.exportFeedbackJson({
          onlyCurrentAuthor: false,
          reportMeta: { title: title },
          totalFiles: appState.comparison ? appState.comparison.stats.totalFiles : 0
        }) : null
      };

      var html = SnapshotExporter.buildSnapshotHtml(INITIAL_SHELL_HTML, snap);
      var dateStr = nowIso.slice(0, 10);
      downloadTextFile('informe_cambios_' + dateStr + '.html', html, 'text/html;charset=utf-8');
      if (includeComments && feedbackMgr.isDirty()) {
        feedbackMgr.markSaved();
        syncDirtyUI();
      }
      $('modal-snapshot').classList.add('hidden');
      showToast('Informe HTML autocontenido descargado.');
    });

    $('btn-print').addEventListener('click', function () { window.print(); });

    $('btn-change-folder').addEventListener('click', function () {
      if (feedbackMgr.isDirty()) {
        if (!window.confirm('Tienes cambios en tus comentarios que aún no has guardado en un fichero JSON. ¿Seguro que quieres salir y descartarlos?')) {
          return;
        }
        feedbackMgr.markSaved();
      }
      appState.rootDirHandle = null;
      autoRefreshCtrl.stop();
      $('workspace-view').classList.add('hidden');
      $('landing-view').classList.remove('hidden');
      syncDirtyUI();
    });

    syncAuthorUI();
    autoRefreshCtrl.sync(false);

    // Check if opened as an exported Snapshot HTML
    var embeddedEl = $('embedded-diff-data');
    if (embeddedEl && embeddedEl.textContent && embeddedEl.textContent.trim() !== 'null') {
      try {
        var snapData = JSON.parse(embeddedEl.textContent);
        if (snapData && snapData.beforeMap && snapData.afterMap) {
          appState.beforeMap = snapData.beforeMap;
          appState.afterMap = snapData.afterMap;
          appState.beforeAssets = snapData.beforeAssets || Object.create(null);
          appState.afterAssets = snapData.afterAssets || Object.create(null);
          appState.sharedAssets = snapData.sharedAssets || Object.create(null);
          appState.beforeLabel = snapData.beforeLabel || 'antes';
          appState.afterLabel = snapData.afterLabel || 'despues';
          appState.reportMeta = snapData.reportMeta || { title: 'Informe de Cambios' };
          appState.isSnapshotMode = true;

          feedbackMgr.setStorageKey(FeedbackManager.computeScopeKey(appState.reportMeta.title || 'snapshot', appState.beforeMap, appState.afterMap));
          feedbackMgr.clearAll();
          if (snapData.feedback) {
            feedbackMgr.importFeedbackPayloads([{ filename: 'snapshot', data: snapData.feedback }]);
          }

          $('landing-view').classList.add('hidden');
          $('workspace-view').classList.remove('hidden');
          $('topbar-title').textContent = appState.reportMeta.title || 'Informe de Cambios';
          $('draft-mode-pill').classList.add('hidden');
          $('snapshot-banner').classList.remove('hidden');
          $('snapshot-banner-title').textContent = appState.reportMeta.title || 'Informe de Cambios';
          $('snapshot-banner-note').textContent = appState.reportMeta.note || '';
          $('snapshot-banner-date').textContent = snapData.generatedAt ? 'Generado: ' + snapData.generatedAt.slice(0, 10) : '';
          recomputeAndRender(false);
          autoRefreshCtrl.sync(false);
        }
      } catch (err) {
        showToast('Error al leer los datos incrustados del informe.');
      }
    }
  }

  if (typeof document !== 'undefined' && document.getElementById('app-root')) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initApp);
    } else {
      initApp();
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
