  /* ========================================================================
   * 4. FEEDBACK MANAGER (Multi-Reviewer N-JSON + Author Detection + Dirty Guard)
   * ======================================================================== */
  var FeedbackManager = (function () {
    var AUTHOR_STORAGE_KEY = 'comparador_reviewer_name';
    var CATEGORIES = {
      suggestion: { label: 'Sugerencia', cls: 'cat-suggestion' },
      question:   { label: 'Duda',       cls: 'cat-question' },
      blocker:    { label: 'Bloqueante', cls: 'cat-blocker' },
      approval:   { label: 'Aprobado',   cls: 'cat-approval' }
    };

    function parseParamFromStr(str, key) {
      if (!str) return '';
      var clean = String(str).replace(/^[?#]/, '');
      if (!clean) return '';
      try {
        var params = new URLSearchParams(clean);
        var val = params.get(key);
        return val ? val.trim() : '';
      } catch (e) {
        return '';
      }
    }

    function resolveInitialAuthor(locationObj, storage) {
      var loc = locationObj || {};
      var fromHash = parseParamFromStr(loc.hash, 'user');
      if (fromHash) return { author: fromHash, source: 'url-param' };
      var fromSearch = parseParamFromStr(loc.search, 'user');
      if (fromSearch) return { author: fromSearch, source: 'url-param' };
      if (storage && typeof storage.getItem === 'function') {
        var stored = storage.getItem(AUTHOR_STORAGE_KEY);
        if (stored && stored.trim()) return { author: stored.trim(), source: 'stored' };
      }
      return { author: '', source: 'none' };
    }

    function slugifyAuthor(author) {
      var clean = FolderLoader.stripAccents(author || '')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');
      return clean || 'anonimo';
    }

    function buildFeedbackFilename(author, optionsOrDate) {
      var opts = (optionsOrDate && !(optionsOrDate instanceof Date)) ? optionsOrDate : {};
      var base = 'feedback_' + slugifyAuthor(author);
      if (opts.includeDate) {
        var d = opts.date || (optionsOrDate instanceof Date ? optionsOrDate : new Date());
        var yyyy = d.getFullYear();
        var mm = String(d.getMonth() + 1).padStart(2, '0');
        var dd = String(d.getDate()).padStart(2, '0');
        return base + '_' + yyyy + '-' + mm + '-' + dd + '.json';
      }
      return base + '.json';
    }

    function computeScopeKey(rootName, beforeMap, afterMap) {
      var pathsSet = Object.create(null);
      Object.keys(beforeMap || {}).forEach(function (k) { pathsSet[k] = true; });
      Object.keys(afterMap || {}).forEach(function (k) { pathsSet[k] = true; });
      var sig = String(rootName || '').trim() + '|' + Object.keys(pathsSet).sort().join('|');
      // Deterministic FNV-1a 32-bit hash for short localStorage scoping
      var hash = 2166136261;
      for (var i = 0; i < sig.length; i++) {
        hash ^= sig.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
      }
      return 'comparador_feedback_draft_v1_' + (hash >>> 0).toString(36);
    }

    function createManager(opts) {
      var options = opts || {};
      var storage = options.storage || null;
      var storageKey = options.storageKey || 'comparador_feedback_draft_v1';

      function setStorageKey(newKey) {
        var clean = String(newKey || '').trim();
        if (clean) storageKey = clean;
        return storageKey;
      }

      function getStorageKey() {
        return storageKey;
      }

      var state = {
        author: (options.initialAuthor || '').trim(),
        comments: [],
        reviewedPaths: new Set(),
        reviewedByPath: Object.create(null),
        resolutions: Object.create(null),
        deletedIds: new Set(),
        dirty: false,
        dirtyCount: 0,
        loadedFiles: []
      };

      function persistDraft() {
        if (!storage || typeof storage.setItem !== 'function') return;
        try {
          if (state.author) storage.setItem(AUTHOR_STORAGE_KEY, state.author);
          storage.setItem(storageKey, JSON.stringify({
            comments: state.comments,
            reviewedPaths: Array.from(state.reviewedPaths),
            resolutions: state.resolutions,
            deletedIds: Array.from(state.deletedIds),
            dirty: state.dirty,
            dirtyCount: state.dirtyCount
          }));
        } catch (e) { /* Ignore quota errors */ }
      }

      function restoreDraft() {
        if (!storage || typeof storage.getItem !== 'function') return false;
        try {
          var raw = storage.getItem(storageKey);
          if (!raw) return false;
          var parsed = JSON.parse(raw);
          if (Array.isArray(parsed.comments)) state.comments = parsed.comments;
          if (Array.isArray(parsed.reviewedPaths)) state.reviewedPaths = new Set(parsed.reviewedPaths);
          if (parsed.resolutions && typeof parsed.resolutions === 'object') state.resolutions = parsed.resolutions;
          if (Array.isArray(parsed.deletedIds)) state.deletedIds = new Set(parsed.deletedIds);
          state.dirty = !!parsed.dirty;
          state.dirtyCount = Number(parsed.dirtyCount) || 0;
          return true;
        } catch (e) {
          return false;
        }
      }

      function setAuthor(name) {
        state.author = String(name || '').trim();
        if (storage && typeof storage.setItem === 'function' && state.author) {
          try { storage.setItem(AUTHOR_STORAGE_KEY, state.author); } catch (e) {}
        }
      }

      function getAuthor() {
        return state.author;
      }

      function normalizeSuggestion(raw) {
        if (!raw || typeof raw !== 'object') return null;
        var proposed = String(raw.proposedText != null ? raw.proposedText : '');
        if (!proposed.trim()) return null;
        return {
          originalText: String(raw.originalText != null ? raw.originalText : ''),
          proposedText: proposed
        };
      }

      function inferOrigin(explicitOrigin, author) {
        if (explicitOrigin === 'ai' || explicitOrigin === 'human') return explicitOrigin;
        if (/^(asistente\s*ia|ai\s*assistant|claude|copilot|cursor|codex|antigravity)/i.test(String(author || '').trim())) {
          return 'ai';
        }
        return 'human';
      }

      function normalizeRound(raw) {
        if (typeof raw === 'number' && isFinite(raw) && raw >= 1) return Math.floor(raw);
        return null;
      }

      function addComment(data) {
        var now = new Date().toISOString();
        var isReply = !!data.parentId;
        var cat = isReply ? 'reply' : (CATEGORIES[data.category] ? data.category : 'suggestion');
        var authorName = String(data.author || state.author || 'Anónimo').trim() || 'Anónimo';
        var comment = {
          id: data.id || ('cmt_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7)),
          parentId: data.parentId || null,
          file: String(data.file || ''),
          scope: data.scope || 'file',
          side: data.side || null,
          lineNumber: typeof data.lineNumber === 'number' ? data.lineNumber : null,
          blockIndex: typeof data.blockIndex === 'number' ? data.blockIndex : null,
          excerpt: String(data.excerpt || '').slice(0, 180),
          anchor: data.anchor || null,
          suggestion: isReply ? null : normalizeSuggestion(data.suggestion),
          category: cat,
          author: authorName,
          origin: inferOrigin(data.origin, authorName),
          round: normalizeRound(data.round),
          text: String(data.text || '').trim(),
          createdAt: now,
          updatedAt: now
        };
        state.comments.push(comment);
        state.dirty = true;
        state.dirtyCount++;
        persistDraft();
        return comment;
      }

      function addReply(parentId, patch) {
        var parent = state.comments.find(function (c) { return c.id === parentId; });
        if (!parent) return null;
        return addComment({
          parentId: parent.id,
          file: parent.file,
          scope: parent.scope,
          side: parent.side,
          lineNumber: parent.lineNumber,
          blockIndex: parent.blockIndex,
          excerpt: parent.excerpt,
          author: (patch && patch.author) || state.author,
          origin: patch && patch.origin,
          round: patch && patch.round,
          text: (patch && patch.text) || ''
        });
      }

      function getReplies(parentId) {
        return state.comments
          .filter(function (c) { return c.parentId === parentId; })
          .sort(function (a, b) { return String(a.createdAt).localeCompare(String(b.createdAt)); });
      }

      function setCommentResolution(commentId, status, note) {
        var st = status === 'resolved' ? 'resolved' : 'open';
        state.resolutions[commentId] = {
          status: st,
          by: state.author || 'Anónimo',
          at: new Date().toISOString(),
          note: String(note || '').trim()
        };
        state.dirty = true;
        state.dirtyCount++;
        persistDraft();
        return state.resolutions[commentId];
      }

      function getCommentResolution(commentId) {
        return state.resolutions[commentId] || { status: 'open', by: null, at: null, note: '' };
      }

      function isCommentResolved(commentId) {
        var res = state.resolutions[commentId];
        return !!(res && res.status === 'resolved');
      }

      function updateComment(id, patch) {
        for (var i = 0; i < state.comments.length; i++) {
          if (state.comments[i].id === id) {
            if (typeof patch.text === 'string') state.comments[i].text = patch.text.trim();
            if (patch.category && CATEGORIES[patch.category]) state.comments[i].category = patch.category;
            if (Object.prototype.hasOwnProperty.call(patch, 'suggestion')) {
              state.comments[i].suggestion = state.comments[i].parentId ? null : normalizeSuggestion(patch.suggestion);
            }
            state.comments[i].updatedAt = new Date().toISOString();
            state.dirty = true;
            state.dirtyCount++;
            persistDraft();
            return state.comments[i];
          }
        }
        return null;
      }

      function deleteComment(id) {
        var before = state.comments.length;
        state.comments = state.comments.filter(function (c) {
          if (c.id === id) {
            state.deletedIds.add(c.id);
            return false;
          }
          return true;
        });
        if (state.comments.length !== before) {
          state.dirty = true;
          state.dirtyCount++;
          persistDraft();
          return true;
        }
        return false;
      }

      function toggleReviewed(path, forcedValue) {
        var val = typeof forcedValue === 'boolean' ? forcedValue : !state.reviewedPaths.has(path);
        var revName = state.author || 'Usuario actual';
        if (val) {
          state.reviewedPaths.add(path);
          if (!state.reviewedByPath[path]) state.reviewedByPath[path] = new Set();
          state.reviewedByPath[path].add(revName);
        } else {
          state.reviewedPaths.delete(path);
          if (state.reviewedByPath[path]) state.reviewedByPath[path].delete(revName);
        }
        state.dirty = true;
        state.dirtyCount++;
        persistDraft();
        return val;
      }

      function isReviewed(path) {
        return state.reviewedPaths.has(path);
      }

      function getReviewersForPath(path) {
        var set = state.reviewedByPath[path];
        if (!set) return [];
        return Array.from(set).sort(function (a, b) { return a.localeCompare(b, 'es'); });
      }

      function isDirty() {
        return state.dirty;
      }

      function getDirtyCount() {
        return state.dirtyCount;
      }

      function markSaved() {
        state.dirty = false;
        state.dirtyCount = 0;
        persistDraft();
      }

      function clearAll() {
        state.comments = [];
        state.reviewedPaths = new Set();
        state.reviewedByPath = Object.create(null);
        state.resolutions = Object.create(null);
        state.deletedIds = new Set();
        state.dirty = false;
        state.dirtyCount = 0;
        state.loadedFiles = [];
        persistDraft();
      }

      function getComments(filter) {
        var f = filter || {};
        return state.comments.filter(function (c) {
          if (f.onlyRoot && c.parentId) return false;
          if (f.file && c.file !== f.file) return false;
          if (f.author && f.author !== 'all' && c.author !== f.author) return false;
          if (f.category && f.category !== 'all' && c.category !== f.category) return false;
          if (f.resolution === 'open' && isCommentResolved(c.id)) return false;
          if (f.resolution === 'resolved' && !isCommentResolved(c.id)) return false;
          return true;
        });
      }

      function getAuthors() {
        var set = Object.create(null);
        for (var i = 0; i < state.comments.length; i++) {
          set[state.comments[i].author] = true;
        }
        return Object.keys(set).sort(function (a, b) { return a.localeCompare(b, 'es'); });
      }

      function exportFeedbackJson(optsExport) {
        var ex = optsExport || {};
        var onlyCurrent = !!ex.onlyCurrentAuthor;
        var currentAuthor = state.author || 'Anónimo';
        var exportedComments = onlyCurrent
          ? state.comments.filter(function (c) {
              return FolderLoader.stripAccents(c.author) === FolderLoader.stripAccents(currentAuthor);
            })
          : state.comments.slice();

        var exportedResolutions = Object.create(null);
        Object.keys(state.resolutions).forEach(function (cid) {
          var r = state.resolutions[cid];
          if (!onlyCurrent || FolderLoader.stripAccents(r.by || '') === FolderLoader.stripAccents(currentAuthor)) {
            exportedResolutions[cid] = r;
          }
        });

        var byCategory = { suggestion: 0, question: 0, blocker: 0, approval: 0 };
        for (var i = 0; i < exportedComments.length; i++) {
          var cat = exportedComments[i].category;
          if (Object.prototype.hasOwnProperty.call(byCategory, cat)) byCategory[cat]++;
        }

        return {
          schemaVersion: '1.2',
          exportedAt: new Date().toISOString(),
          reviewer: currentAuthor,
          reportMeta: ex.reportMeta || {},
          summary: {
            totalFiles: Number(ex.totalFiles) || 0,
            reviewedFiles: state.reviewedPaths.size,
            totalComments: exportedComments.length,
            byCategory: byCategory
          },
          reviewedPaths: Array.from(state.reviewedPaths).sort(),
          deletedIds: Array.from(state.deletedIds).sort(),
          resolutions: exportedResolutions,
          comments: exportedComments
        };
      }

      function importFeedbackPayloads(payloads) {
        var importedFiles = 0;
        var addedComments = 0;
        var updatedComments = 0;
        var updatedResolutions = 0;
        var updatedReviews = 0;
        var skippedInvalid = 0;

        var byId = Object.create(null);
        for (var i = 0; i < state.comments.length; i++) {
          byId[state.comments[i].id] = state.comments[i];
        }

        for (var p = 0; p < payloads.length; p++) {
          var item = payloads[p];
          var data;
          try {
            data = typeof item.data === 'string' ? JSON.parse(item.data) : item.data;
          } catch (e) {
            skippedInvalid++;
            continue;
          }
          if (!data || typeof data !== 'object' || !Array.isArray(data.comments)) {
            skippedInvalid++;
            continue;
          }
          importedFiles++;
          if (item.filename && state.loadedFiles.indexOf(item.filename) === -1) {
            state.loadedFiles.push(item.filename);
          }
          if (Array.isArray(data.deletedIds)) {
            for (var d = 0; d < data.deletedIds.length; d++) {
              if (typeof data.deletedIds[d] === 'string') {
                state.deletedIds.add(data.deletedIds[d]);
              }
            }
          }
          if (Array.isArray(data.reviewedPaths)) {
            var reviewerName = String(data.reviewer || 'Anónimo').trim() || 'Anónimo';
            for (var r = 0; r < data.reviewedPaths.length; r++) {
              if (typeof data.reviewedPaths[r] === 'string') {
                var rp = data.reviewedPaths[r];
                state.reviewedPaths.add(rp);
                if (!state.reviewedByPath[rp]) state.reviewedByPath[rp] = new Set();
                if (!state.reviewedByPath[rp].has(reviewerName)) {
                  state.reviewedByPath[rp].add(reviewerName);
                  updatedReviews++;
                }
              }
            }
          }
          if (data.resolutions && typeof data.resolutions === 'object') {
            Object.keys(data.resolutions).forEach(function (cid) {
              var incRes = data.resolutions[cid];
              if (!incRes || typeof incRes !== 'object') return;
              var curRes = state.resolutions[cid];
              if (!curRes || String(incRes.at || '') > String(curRes.at || '')) {
                state.resolutions[cid] = {
                  status: incRes.status === 'resolved' ? 'resolved' : 'open',
                  by: String(incRes.by || data.reviewer || 'Anónimo'),
                  at: incRes.at || new Date().toISOString(),
                  note: String(incRes.note || '')
                };
                updatedResolutions++;
              }
            });
          }
          for (var c = 0; c < data.comments.length; c++) {
            var inc = data.comments[c];
            if (!inc || !inc.id || typeof inc.text !== 'string') continue;
            if (state.deletedIds.has(String(inc.id))) continue;
            var incAuthor = String(inc.author || data.reviewer || 'Anónimo');
            var normalized = {
              id: String(inc.id),
              parentId: inc.parentId ? String(inc.parentId) : null,
              file: String(inc.file || ''),
              scope: inc.scope || 'file',
              side: inc.side || null,
              lineNumber: typeof inc.lineNumber === 'number' ? inc.lineNumber : null,
              blockIndex: typeof inc.blockIndex === 'number' ? inc.blockIndex : null,
              excerpt: String(inc.excerpt || '').slice(0, 180),
              anchor: inc.anchor || null,
              suggestion: inc.parentId ? null : normalizeSuggestion(inc.suggestion),
              category: inc.parentId ? 'reply' : (CATEGORIES[inc.category] ? inc.category : 'suggestion'),
              author: incAuthor,
              origin: inferOrigin(inc.origin, incAuthor),
              round: normalizeRound(inc.round),
              text: String(inc.text),
              createdAt: inc.createdAt || new Date().toISOString(),
              updatedAt: inc.updatedAt || inc.createdAt || new Date().toISOString()
            };

            var existing = byId[normalized.id];
            if (!existing) {
              byId[normalized.id] = normalized;
              state.comments.push(normalized);
              addedComments++;
            } else if (String(normalized.updatedAt) > String(existing.updatedAt)) {
              Object.assign(existing, normalized);
              updatedComments++;
            }
          }
        }

        // Purge any comment marked deleted by tombstones
        var removedComments = 0;
        if (state.deletedIds.size > 0) {
          var beforePurgeLen = state.comments.length;
          state.comments = state.comments.filter(function (c) { return !state.deletedIds.has(c.id); });
          removedComments = beforePurgeLen - state.comments.length;
        }

        var hasChanges = (addedComments + updatedComments + updatedResolutions + removedComments + updatedReviews) > 0;
        persistDraft();
        return {
          importedFiles: importedFiles,
          addedComments: addedComments,
          updatedComments: updatedComments,
          updatedResolutions: updatedResolutions,
          removedComments: removedComments,
          updatedReviews: updatedReviews,
          hasChanges: hasChanges,
          skippedInvalid: skippedInvalid
        };
      }

      function exportMarkdownSummary(optsMd) {
        var o = optsMd || {};
        var lines = ['# Resumen de Feedback y Comentarios', ''];
        if (o.reportMeta && o.reportMeta.title) {
          lines.push('**Revisión:** ' + o.reportMeta.title);
        }
        lines.push('**Total de comentarios:** ' + state.comments.length);
        lines.push('**Archivos marcados como revisados:** ' + state.reviewedPaths.size);
        lines.push('');

        var byFile = Object.create(null);
        for (var i = 0; i < state.comments.length; i++) {
          var c = state.comments[i];
          if (!byFile[c.file]) byFile[c.file] = [];
          byFile[c.file].push(c);
        }

        var files = Object.keys(byFile).sort();
        if (files.length === 0) {
          lines.push('_No hay comentarios registrados todavía._');
          return lines.join('\n');
        }

        for (var f = 0; f < files.length; f++) {
          var fp = files[f];
          lines.push('## 📄 ' + fp);
          lines.push('');
          var list = byFile[fp];
          for (var j = 0; j < list.length; j++) {
            var cm = list[j];
            var catLabel = (CATEGORIES[cm.category] || CATEGORIES.suggestion).label;
            var loc = cm.lineNumber ? ' (Línea ' + cm.lineNumber + ')' : ' (Comentario general)';
            lines.push('- **[' + catLabel + ']** _' + cm.author + '_' + loc + ': ' + cm.text);
            if (cm.excerpt) {
              lines.push('  > `' + cm.excerpt + '`');
            }
          }
          lines.push('');
        }
        return lines.join('\n');
      }

      function buildStatusSummary(files, reportMeta) {
        var fileList = files || [];
        var rows = [];
        var totals = {
          totalFiles: fileList.length,
          readyFiles: 0,
          blockerFiles: 0,
          questionFiles: 0,
          suggestionFiles: 0,
          totalComments: 0,
          resolvedComments: 0,
          reviewedFilesCount: 0,
          uniqueReviewers: []
        };
        var reviewerSet = Object.create(null);

        for (var i = 0; i < fileList.length; i++) {
          var f = fileList[i];
          var fc = getComments({ file: f.path, onlyRoot: true });
          if (f.oldPath && f.oldPath !== f.path) {
            var oldFc = getComments({ file: f.oldPath, onlyRoot: true });
            var seenId = Object.create(null);
            fc.forEach(function (c) { seenId[c.id] = true; });
            oldFc.forEach(function (c) { if (!seenId[c.id]) fc.push(c); });
          }
          var counts = { blocker: 0, question: 0, suggestion: 0, approval: 0, resolved: 0, total: fc.length };
          for (var j = 0; j < fc.length; j++) {
            var cm = fc[j];
            if (cm.author) reviewerSet[cm.author] = true;
            if (isCommentResolved(cm.id)) {
              counts.resolved++;
              totals.resolvedComments++;
            } else {
              var cat = cm.category;
              if (Object.prototype.hasOwnProperty.call(counts, cat)) counts[cat]++;
            }
          }
          var reviewers = getReviewersForPath(f.path);
          reviewers.forEach(function (rv) { reviewerSet[rv] = true; });
          if (reviewers.length > 0 || isReviewed(f.path)) totals.reviewedFilesCount++;

          var semaphore;
          if (counts.blocker > 0) {
            semaphore = { key: 'blocker', icon: '🔴', label: 'Bloqueante' };
            totals.blockerFiles++;
          } else if (counts.question > 0) {
            semaphore = { key: 'question', icon: '🟣', label: 'Con dudas' };
            totals.questionFiles++;
          } else if (counts.suggestion > 0) {
            semaphore = { key: 'suggestion', icon: '🟡', label: 'Con sugerencias' };
            totals.suggestionFiles++;
          } else {
            semaphore = { key: 'ready', icon: '🟢', label: 'Listo' };
            totals.readyFiles++;
          }
          totals.totalComments += counts.total;

          rows.push({
            path: f.path,
            status: f.status,
            additions: f.additions || 0,
            deletions: f.deletions || 0,
            reviewers: reviewers,
            counts: counts,
            semaphore: semaphore
          });
        }

        totals.uniqueReviewers = Object.keys(reviewerSet).sort(function (a, b) { return a.localeCompare(b, 'es'); });
        return {
          generatedAt: new Date().toISOString(),
          reportMeta: reportMeta || {},
          totals: totals,
          rows: rows
        };
      }

      function exportAiRevisionPack(optsAi) {
        var o = optsAi || {};
        var onlyOpen = o.onlyOpen !== false;
        var includeApprovals = !!o.includeApprovals;
        var includeProtocol = o.includeProtocol !== false;
        var format = o.format === 'json' ? 'json' : 'markdown';
        var severityRank = { blocker: 0, question: 1, suggestion: 2, approval: 3 };
        var severityTag = {
          blocker: 'BLOQUEANTE',
          question: 'DUDA',
          suggestion: 'SUGERENCIA',
          approval: 'APROBADO'
        };

        var roots = state.comments.filter(function (c) {
          if (c.parentId) return false;
          if (onlyOpen && isCommentResolved(c.id)) return false;
          if (!includeApprovals && c.category === 'approval') return false;
          return true;
        });

        var byFile = Object.create(null);
        for (var i = 0; i < roots.length; i++) {
          var cm = roots[i];
          var fp = cm.file || '(sin archivo)';
          if (!byFile[fp]) byFile[fp] = [];
          byFile[fp].push(cm);
        }

        var fileNames = Object.keys(byFile).sort();
        var structuredFiles = fileNames.map(function (fp) {
          var items = byFile[fp].slice().sort(function (a, b) {
            var ra = Object.prototype.hasOwnProperty.call(severityRank, a.category) ? severityRank[a.category] : 9;
            var rb = Object.prototype.hasOwnProperty.call(severityRank, b.category) ? severityRank[b.category] : 9;
            if (ra !== rb) return ra - rb;
            return (a.lineNumber || 0) - (b.lineNumber || 0);
          });

          return {
            file: fp,
            threads: items.map(function (c) {
              var anch = c.anchor || null;
              var replies = getReplies(c.id).map(function (rp) {
                return {
                  id: rp.id,
                  author: rp.author,
                  origin: inferOrigin(rp.origin, rp.author),
                  round: normalizeRound(rp.round),
                  text: rp.text,
                  createdAt: rp.createdAt
                };
              });
              return {
                commentId: c.id,
                category: c.category,
                severity: severityTag[c.category] || c.category.toUpperCase(),
                resolved: isCommentResolved(c.id),
                author: c.author,
                origin: inferOrigin(c.origin, c.author),
                round: normalizeRound(c.round),
                scope: c.scope,
                side: c.side,
                lineNumber: c.lineNumber,
                sectionHeading: anch ? (anch.sectionHeading || '') : '',
                exactText: (anch && anch.exactText) || c.excerpt || '',
                quote: anch && anch.quote ? anch.quote : null,
                contextBefore: anch ? (anch.contextBefore || '') : '',
                contextAfter: anch ? (anch.contextAfter || '') : '',
                text: c.text,
                suggestion: c.suggestion || null,
                replies: replies
              };
            })
          };
        });

        if (format === 'json') {
          return JSON.stringify({
            schemaVersion: '1.2',
            generatedAt: new Date().toISOString(),
            reportMeta: o.reportMeta || {},
            onlyOpen: onlyOpen,
            includeApprovals: includeApprovals,
            totalThreads: roots.length,
            files: structuredFiles
          }, null, 2);
        }

        var lines = ['# Paquete de Revisión para Asistente IA', ''];
        if (o.reportMeta && o.reportMeta.title) {
          lines.push('**Revisión:** ' + o.reportMeta.title);
        }
        lines.push('**Fecha:** ' + new Date().toISOString().slice(0, 10));
        lines.push('**Hilos incluidos:** ' + roots.length + (onlyOpen ? ' (solo pendientes)' : ' (todos)'));
        lines.push('');

        if (includeProtocol) {
          lines.push('## Protocolo para el Asistente IA');
          lines.push('');
          lines.push('1. Aplica los cambios solicitados en hilos **BLOQUEANTE** y **SUGERENCIA** sobre los archivos correspondientes (rotando `despues/` -> `antes/` y escribiendo la nueva versión en `despues/`, o en `despues_2/` si trabajas en modo dry-run).');
          lines.push('2. Cuando un hilo incluya un bloque **Cambio propuesto (`originalText` -> `proposedText`)**, prioriza aplicar esa redacción exacta salvo que exista una respuesta posterior en el hilo indicando otro ajuste.');
          lines.push('3. **No inventes respuestas** a los hilos marcados como **DUDA**: deja constancia de la pregunta pendiente para decisión humana.');
          lines.push('4. Genera o actualiza `feedback/feedback_ai_assistant.json` (`schemaVersion: "1.2"`) con una respuesta (`parentId` = `commentId`) explicando cada cambio aplicado, **sin** añadir entradas en `resolutions` como `resolved` (la validación final la hacen los revisores humanos en la siguiente ronda).');
          lines.push('');
        }

        if (structuredFiles.length === 0) {
          lines.push('_No hay hilos pendientes que requieran acción según los filtros seleccionados._');
          return lines.join('\n');
        }

        for (var fi = 0; fi < structuredFiles.length; fi++) {
          var fObj = structuredFiles[fi];
          lines.push('## 📄 `' + fObj.file + '`');
          lines.push('');
          for (var ti = 0; ti < fObj.threads.length; ti++) {
            var th = fObj.threads[ti];
            var loc = th.lineNumber ? ('Línea ' + th.lineNumber + (th.side === 'before' ? ' (antes)' : '')) : 'Nivel archivo';
            lines.push('### [' + th.severity + '] `' + th.commentId + '` · ' + loc + ' · por **' + th.author + '**');
            if (th.sectionHeading) lines.push('- **Sección:** `' + th.sectionHeading + '`');
            if (th.quote && th.quote.exact) {
              lines.push('- **Texto seleccionado:** `"' + th.quote.exact + '"`' +
                (th.quote.prefix || th.quote.suffix ? ' (contexto: `...' + th.quote.prefix + '[' + th.quote.exact + ']' + th.quote.suffix + '...`)' : ''));
            } else if (th.exactText) {
              lines.push('- **Línea de referencia:** `' + th.exactText + '`');
            }
            lines.push('- **Comentario:** ' + th.text);
            if (th.suggestion && th.suggestion.proposedText) {
              lines.push('- **Cambio propuesto:**');
              lines.push('  - Original: `' + th.suggestion.originalText + '`');
              lines.push('  - Propuesto: `' + th.suggestion.proposedText + '`');
            }
            if (th.replies.length > 0) {
              lines.push('- **Respuestas en hilo:**');
              for (var ri = 0; ri < th.replies.length; ri++) {
                var rp = th.replies[ri];
                lines.push('  - **' + rp.author + ':** ' + rp.text);
              }
            }
            lines.push('');
          }
        }
        return lines.join('\n');
      }

      return {
        setAuthor: setAuthor,
        getAuthor: getAuthor,
        addComment: addComment,
        addReply: addReply,
        getReplies: getReplies,
        setCommentResolution: setCommentResolution,
        getCommentResolution: getCommentResolution,
        isCommentResolved: isCommentResolved,
        updateComment: updateComment,
        deleteComment: deleteComment,
        toggleReviewed: toggleReviewed,
        isReviewed: isReviewed,
        getReviewersForPath: getReviewersForPath,
        getReviewedPaths: function () { return Array.from(state.reviewedPaths); },
        isDirty: isDirty,
        getDirtyCount: getDirtyCount,
        markSaved: markSaved,
        clearAll: clearAll,
        restoreDraft: restoreDraft,
        setStorageKey: setStorageKey,
        getStorageKey: getStorageKey,
        getComments: getComments,
        getAuthors: getAuthors,
        getLoadedFiles: function () { return state.loadedFiles.slice(); },
        exportFeedbackJson: exportFeedbackJson,
        importFeedbackPayloads: importFeedbackPayloads,
        exportMarkdownSummary: exportMarkdownSummary,
        buildStatusSummary: buildStatusSummary,
        exportAiRevisionPack: exportAiRevisionPack
      };
    }

    function csvCell(val) {
      var s = String(val == null ? '' : val);
      if (typeof val !== 'number' && /(?:^[\t\r\n]|^[\s\u0000-\u001f]*[=+\-@])/.test(s)) {
        s = "'" + s;
      }
      return '"' + s.replace(/"/g, '""') + '"';
    }

    function exportStatusSummaryCsv(summary) {
      var statusMap = { modified: 'Modificado', renamed: 'Renombrado', added: 'Añadido', deleted: 'Eliminado', unchanged: 'Sin cambios' };
      var lines = [
        ['Semáforo', 'Archivo', 'Estado Documento', 'Líneas +', 'Líneas -', 'Revisado por', 'Nº Revisores', 'Bloqueantes', 'Dudas', 'Sugerencias', 'Aprobados', 'Resueltos', 'Total Hilos']
          .map(csvCell).join(';')
      ];
      (summary.rows || []).forEach(function (r) {
        lines.push([
          r.semaphore.icon + ' ' + r.semaphore.label,
          r.path,
          statusMap[r.status] || r.status,
          r.additions,
          r.deletions,
          r.reviewers.join(', '),
          r.reviewers.length,
          r.counts.blocker,
          r.counts.question,
          r.counts.suggestion,
          r.counts.approval,
          r.counts.resolved,
          r.counts.total
        ].map(csvCell).join(';'));
      });
      return '\uFEFF' + lines.join('\r\n');
    }

    function exportStatusSummaryMarkdown(summary, allComments, isResolvedFn) {
      var statusMap = { modified: 'Modificado', renamed: 'Renombrado', added: 'Añadido', deleted: 'Eliminado', unchanged: 'Sin cambios' };
      var t = summary.totals;
      var lines = [
        '# Acta de Revisión Documental',
        '',
        '**Título:** ' + ((summary.reportMeta && summary.reportMeta.title) || 'Revisión de cambios'),
        '**Fecha:** ' + String(summary.generatedAt || '').slice(0, 10),
        '**Participantes:** ' + (t.uniqueReviewers.length ? t.uniqueReviewers.join(', ') : 'Sin participantes registrados'),
        '**Resumen:** ' + t.totalFiles + ' archivos (' + t.readyFiles + ' listos, ' + t.blockerFiles + ' con bloqueantes, ' + t.questionFiles + ' con dudas, ' + t.suggestionFiles + ' con sugerencias) · ' + t.totalComments + ' hilos (' + (t.resolvedComments || 0) + ' resueltos).',
        '',
        '| Semáforo | Archivo | Estado | Revisado por | Bloq. | Dudas | Sug. | Aprob. | Resueltos |',
        '| --- | --- | --- | --- | --- | --- | --- | --- | --- |'
      ];
      (summary.rows || []).forEach(function (r) {
        lines.push(
          '| ' + r.semaphore.icon + ' ' + r.semaphore.label +
          ' | `' + r.path + '`' +
          ' | ' + (statusMap[r.status] || r.status) +
          ' | ' + (r.reviewers.length ? r.reviewers.join(', ') : '—') +
          ' | ' + r.counts.blocker +
          ' | ' + r.counts.question +
          ' | ' + r.counts.suggestion +
          ' | ' + r.counts.approval +
          ' | ' + r.counts.resolved + ' |'
        );
      });

      var critical = (allComments || []).filter(function (c) {
        if (c.parentId) return false;
        if (typeof isResolvedFn === 'function' && isResolvedFn(c.id)) return false;
        return c.category === 'blocker' || c.category === 'question';
      });
      if (critical.length > 0) {
        lines.push('', '## Puntos críticos abiertos (Bloqueantes y Dudas)', '');
        critical.forEach(function (c) {
          var badge = c.category === 'blocker' ? '🔴 Bloqueante' : '🟣 Duda';
          var loc = c.lineNumber ? ' (L' + c.lineNumber + ')' : '';
          lines.push('- **[' + badge + ']** `' + c.file + '`' + loc + ' — _' + c.author + '_: ' + c.text);
        });
      }
      return lines.join('\n');
    }

    function exportCriticMarkup(file, comments, relocMap, options) {
      if (!file) return '';
      var opts = options || {};
      var onlyOpen = opts.onlyOpen !== false;
      var isResolvedFn = typeof opts.isResolvedFn === 'function' ? opts.isResolvedFn : null;
      var ops = file.ops || DiffEngine.diffLines(file.oldText || '', file.newText || '');
      var rootComments = (comments || []).filter(function (c) {
        if (c.parentId) return false;
        if (onlyOpen && isResolvedFn && isResolvedFn(c.id)) return false;
        return true;
      });

      var fileHeaderComments = [];
      var byAfterLine = Object.create(null);
      var byBeforeLine = Object.create(null);

      rootComments.forEach(function (c) {
        var r = relocMap && relocMap[c.id];
        var side = (r && r.side) ? r.side : c.side;
        var ln = (r && r.lineNumber) ? r.lineNumber : c.lineNumber;
        if (c.scope === 'file' || !ln || (r && r.status === 'outdated')) {
          fileHeaderComments.push(c);
        } else if (side === 'before') {
          if (!byBeforeLine[ln]) byBeforeLine[ln] = [];
          byBeforeLine[ln].push(c);
        } else {
          if (!byAfterLine[ln]) byAfterLine[ln] = [];
          byAfterLine[ln].push(c);
        }
      });

      function formatCommentTag(c) {
        var tag = (CATEGORIES[c.category] ? CATEGORIES[c.category].label : c.category).toUpperCase();
        var msg = c.text || '';
        if (c.suggestion && c.suggestion.proposedText) {
          msg += (msg ? ' | ' : '') + 'Propuesta: "' + c.suggestion.proposedText + '"';
        }
        return '{>>' + c.author + ' [' + tag + ']: ' + msg.replace(/<<|>>/g, '') + '<<}';
      }

      function attachLineComments(lineText, lineComments) {
        if (!lineComments || lineComments.length === 0) return lineText;
        var result = lineText;
        var suffixTags = [];
        lineComments.forEach(function (c) {
          var qExact = c.anchor && c.anchor.quote && c.anchor.quote.exact;
          var tag = formatCommentTag(c);
          if (qExact && result.indexOf(qExact) !== -1 && result.indexOf('{==' + qExact + '==}') === -1) {
            result = result.replace(qExact, '{==' + qExact + '==}' + tag);
          } else {
            suffixTags.push(tag);
          }
        });
        if (suffixTags.length > 0) {
          result += ' ' + suffixTags.join(' ');
        }
        return result;
      }

      var lines = [];
      fileHeaderComments.forEach(function (c) {
        lines.push('{>>[Archivo] ' + c.author + ' [' + ((CATEGORIES[c.category] && CATEGORIES[c.category].label) || c.category).toUpperCase() + ']: ' + (c.text || '').replace(/<<|>>/g, '') + '<<}');
      });

      var idx = 0;
      while (idx < ops.length) {
        var op = ops[idx];
        if (op.type === 'equal') {
          var eqComments = (byAfterLine[op.newLine] || []).concat(byBeforeLine[op.oldLine] || []);
          lines.push(attachLineComments(op.text, eqComments));
          idx++;
        } else if (op.type === 'delete') {
          var dels = [];
          var inss = [];
          while (idx < ops.length && ops[idx].type === 'delete') { dels.push(ops[idx]); idx++; }
          while (idx < ops.length && ops[idx].type === 'insert') { inss.push(ops[idx]); idx++; }
          var paired = Math.min(dels.length, inss.length);
          for (var p = 0; p < paired; p++) {
            var sub = '{~~' + dels[p].text + '~>' + inss[p].text + '~~}';
            var pComments = (byBeforeLine[dels[p].oldLine] || []).concat(byAfterLine[inss[p].newLine] || []);
            if (pComments.length > 0) sub += ' ' + pComments.map(formatCommentTag).join(' ');
            lines.push(sub);
          }
          for (var d = paired; d < dels.length; d++) {
            var delStr = '{--' + dels[d].text + '--}';
            var dComments = byBeforeLine[dels[d].oldLine] || [];
            if (dComments.length > 0) delStr += ' ' + dComments.map(formatCommentTag).join(' ');
            lines.push(delStr);
          }
          for (var ins = paired; ins < inss.length; ins++) {
            var insStr = '{++' + inss[ins].text + '++}';
            var iComments = byAfterLine[inss[ins].newLine] || [];
            if (iComments.length > 0) insStr += ' ' + iComments.map(formatCommentTag).join(' ');
            lines.push(insStr);
          }
        } else {
          var addStr = '{++' + op.text + '++}';
          var aComments = byAfterLine[op.newLine] || [];
          if (aComments.length > 0) addStr += ' ' + aComments.map(formatCommentTag).join(' ');
          lines.push(addStr);
          idx++;
        }
      }

      return lines.join('\n');
    }

    return {
      CATEGORIES: CATEGORIES,
      AUTHOR_STORAGE_KEY: AUTHOR_STORAGE_KEY,
      resolveInitialAuthor: resolveInitialAuthor,
      slugifyAuthor: slugifyAuthor,
      buildFeedbackFilename: buildFeedbackFilename,
      computeScopeKey: computeScopeKey,
      exportStatusSummaryCsv: exportStatusSummaryCsv,
      exportStatusSummaryMarkdown: exportStatusSummaryMarkdown,
      exportCriticMarkup: exportCriticMarkup,
      createManager: createManager
    };
  })();

