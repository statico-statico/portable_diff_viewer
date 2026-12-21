/* ========================================================================
 * FEEDBACK MANAGER (Multi-Reviewer N-JSON + Inherited Base Threads + Guard)
 * ======================================================================== */

import { ProjectLoader } from './projectLoader.js';
import { DiffEngine } from './diffEngine.js';

const AUTHOR_STORAGE_KEY = 'comparador_reviewer_name';
const CATEGORIES = {
  suggestion: { label: 'Sugerencia', cls: 'cat-suggestion' },
  question:   { label: 'Duda',       cls: 'cat-question' },
  blocker:    { label: 'Bloqueante', cls: 'cat-blocker' },
  approval:   { label: 'Aprobado',   cls: 'cat-approval' }
};

function parseParamFromStr(str, key) {
  if (!str) return '';
  const clean = String(str).replace(/^[?#]/, '');
  if (!clean) return '';
  try {
    const params = new URLSearchParams(clean);
    const val = params.get(key);
    return val ? val.trim() : '';
  } catch {
    return '';
  }
}

function resolveInitialAuthor(locationObj, storage) {
  const loc = locationObj || {};
  const fromHash = parseParamFromStr(loc.hash, 'user');
  if (fromHash) return { author: fromHash, source: 'url-param' };
  const fromSearch = parseParamFromStr(loc.search, 'user');
  if (fromSearch) return { author: fromSearch, source: 'url-param' };
  if (storage && typeof storage.getItem === 'function') {
    const stored = storage.getItem(AUTHOR_STORAGE_KEY);
    if (stored && stored.trim()) return { author: stored.trim(), source: 'stored' };
  }
  return { author: '', source: 'none' };
}

function slugifyAuthor(author) {
  const clean = ProjectLoader.stripAccents(author || '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return clean || 'anonimo';
}

function buildFeedbackFilename(author, optionsOrDate) {
  const opts = optionsOrDate && !(optionsOrDate instanceof Date) ? optionsOrDate : {};
  const base = `feedback_${slugifyAuthor(author)}`;
  if (opts.includeDate) {
    const d = opts.date || (optionsOrDate instanceof Date ? optionsOrDate : new Date());
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${base}_${yyyy}-${mm}-${dd}.json`;
  }
  return `${base}.json`;
}

function createManager(opts) {
  const options = opts || {};
  const storage = options.storage || null;
  let storageKey = options.storageKey || 'comparador_feedback_draft_v2';

  const state = {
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
      if (!state.dirty) {
        if (typeof storage.removeItem === 'function') {
          storage.removeItem(storageKey);
        }
        return;
      }
      storage.setItem(storageKey, JSON.stringify({
        comments: state.comments,
        reviewedPaths: Array.from(state.reviewedPaths),
        resolutions: state.resolutions,
        deletedIds: Array.from(state.deletedIds),
        dirty: state.dirty,
        dirtyCount: state.dirtyCount,
        savedAt: new Date().toISOString()
      }));
    } catch {}
  }

  function setStorageKey(nextKey) {
    if (nextKey && typeof nextKey === 'string') {
      storageKey = nextKey;
    }
  }

  function peekDraft(key) {
    if (!storage || typeof storage.getItem !== 'function') return null;
    try {
      const raw = storage.getItem(key || storageKey);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.dirty || !(Number(parsed.dirtyCount) > 0)) return null;
      return {
        comments: Array.isArray(parsed.comments) ? parsed.comments : [],
        reviewedPaths: Array.isArray(parsed.reviewedPaths) ? parsed.reviewedPaths : [],
        resolutions: parsed.resolutions && typeof parsed.resolutions === 'object' ? parsed.resolutions : {},
        deletedIds: Array.isArray(parsed.deletedIds) ? parsed.deletedIds : [],
        dirty: true,
        dirtyCount: Number(parsed.dirtyCount) || 1,
        savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : ''
      };
    } catch {
      return null;
    }
  }

  function clearDraft(key) {
    if (!storage || typeof storage.removeItem !== 'function') return;
    try {
      storage.removeItem(key || storageKey);
    } catch {}
  }

  function applyDraft(draftObj) {
    if (!draftObj || typeof draftObj !== 'object') return false;
    const byId = Object.create(null);
    for (let i = 0; i < state.comments.length; i++) {
      byId[state.comments[i].id] = state.comments[i];
    }
    if (Array.isArray(draftObj.deletedIds)) {
      for (let d = 0; d < draftObj.deletedIds.length; d++) {
        if (typeof draftObj.deletedIds[d] === 'string') {
          state.deletedIds.add(draftObj.deletedIds[d]);
        }
      }
    }
    if (Array.isArray(draftObj.comments)) {
      for (let c = 0; c < draftObj.comments.length; c++) {
        const inc = draftObj.comments[c];
        if (!inc || !inc.id || typeof inc.text !== 'string') continue;
        if (state.deletedIds.has(String(inc.id))) continue;
        const existing = byId[inc.id];
        if (!existing) {
          byId[inc.id] = Object.assign({}, inc);
          state.comments.push(byId[inc.id]);
        } else if (String(inc.updatedAt || '') >= String(existing.updatedAt || '')) {
          Object.assign(existing, inc);
        }
      }
    }
    if (state.deletedIds.size > 0) {
      state.comments = state.comments.filter((c) => !state.deletedIds.has(c.id));
    }
    if (Array.isArray(draftObj.reviewedPaths)) {
      const revName = state.author || 'Usuario actual';
      for (let r = 0; r < draftObj.reviewedPaths.length; r++) {
        const rp = draftObj.reviewedPaths[r];
        if (typeof rp === 'string') {
          state.reviewedPaths.add(rp);
          if (!state.reviewedByPath[rp]) state.reviewedByPath[rp] = new Set();
          state.reviewedByPath[rp].add(revName);
        }
      }
    }
    if (draftObj.resolutions && typeof draftObj.resolutions === 'object') {
      Object.keys(draftObj.resolutions).forEach((cid) => {
        const incRes = draftObj.resolutions[cid];
        if (!incRes || typeof incRes !== 'object') return;
        const curRes = state.resolutions[cid];
        if (!curRes || String(incRes.at || '') >= String(curRes.at || '')) {
          state.resolutions[cid] = incRes;
        }
      });
    }
    state.dirty = true;
    state.dirtyCount = Math.max(1, Number(draftObj.dirtyCount) || 1);
    persistDraft();
    return true;
  }

  function getOpenBlockers() {
    return state.comments
      .filter((c) => !c.parentId && c.category === 'blocker' && !isCommentResolved(c.id))
      .sort((a, b) => {
        const fc = String(a.file || '').localeCompare(String(b.file || ''), 'es');
        if (fc !== 0) return fc;
        return (a.lineNumber || 0) - (b.lineNumber || 0);
      });
  }

  function restoreDraft() {
    if (!storage || typeof storage.getItem !== 'function') return false;
    try {
      const raw = storage.getItem(storageKey);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed.comments)) state.comments = parsed.comments;
      if (Array.isArray(parsed.reviewedPaths)) state.reviewedPaths = new Set(parsed.reviewedPaths);
      if (parsed.resolutions && typeof parsed.resolutions === 'object') state.resolutions = parsed.resolutions;
      if (Array.isArray(parsed.deletedIds)) state.deletedIds = new Set(parsed.deletedIds);
      state.dirty = Boolean(parsed.dirty);
      state.dirtyCount = Number(parsed.dirtyCount) || 0;
      return true;
    } catch {
      return false;
    }
  }

  function setAuthor(name) {
    state.author = String(name || '').trim();
    if (storage && typeof storage.setItem === 'function' && state.author) {
      try { storage.setItem(AUTHOR_STORAGE_KEY, state.author); } catch {}
    }
  }

  function getAuthor() {
    return state.author;
  }

  function normalizeSuggestion(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const proposed = String(raw.proposedText != null ? raw.proposedText : '');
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
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 1) return Math.floor(raw);
    return null;
  }

  function addComment(data) {
    const now = new Date().toISOString();
    const isReply = Boolean(data.parentId);
    const cat = isReply ? 'reply' : (CATEGORIES[data.category] ? data.category : 'suggestion');
    const authorName = String(data.author || state.author || 'Anónimo').trim() || 'Anónimo';
    const comment = {
      id: data.id || `cmt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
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
    const parent = state.comments.find((c) => c.id === parentId);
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
      .filter((c) => c.parentId === parentId)
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  }

  function setCommentResolution(commentId, status, note) {
    const st = status === 'resolved' ? 'resolved' : 'open';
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
    const res = state.resolutions[commentId];
    return Boolean(res && res.status === 'resolved');
  }

  function updateComment(id, patch) {
    for (let i = 0; i < state.comments.length; i++) {
      if (state.comments[i].id === id) {
        if (typeof patch.text === 'string') state.comments[i].text = patch.text.trim();
        if (patch.category && CATEGORIES[patch.category]) state.comments[i].category = patch.category;
        if (Object.prototype.hasOwnProperty.call(patch, 'suggestion')) {
          state.comments[i].suggestion = state.comments[i].parentId ? null : normalizeSuggestion(patch.suggestion);
        }
        // Editing an inherited comment promotes it into the current iteration
        if (state.comments[i].inheritedFrom) {
          delete state.comments[i].inheritedFrom;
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
    const before = state.comments.length;
    state.comments = state.comments.filter((c) => {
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

  function toggleReviewed(filePath, forcedValue) {
    const val = typeof forcedValue === 'boolean' ? forcedValue : !state.reviewedPaths.has(filePath);
    const revName = state.author || 'Usuario actual';
    if (val) {
      state.reviewedPaths.add(filePath);
      if (!state.reviewedByPath[filePath]) state.reviewedByPath[filePath] = new Set();
      state.reviewedByPath[filePath].add(revName);
    } else {
      state.reviewedPaths.delete(filePath);
      if (state.reviewedByPath[filePath]) state.reviewedByPath[filePath].delete(revName);
    }
    state.dirty = true;
    state.dirtyCount++;
    persistDraft();
    return val;
  }

  function isReviewed(filePath) {
    return state.reviewedPaths.has(filePath);
  }

  function getReviewersForPath(filePath) {
    const set = state.reviewedByPath[filePath];
    if (!set) return [];
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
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

  function clearAll(optsClear) {
    const keepDraft = Boolean(optsClear && optsClear.keepDraft);
    state.comments = [];
    state.reviewedPaths = new Set();
    state.reviewedByPath = Object.create(null);
    state.resolutions = Object.create(null);
    state.deletedIds = new Set();
    state.dirty = false;
    state.dirtyCount = 0;
    state.loadedFiles = [];
    if (!keepDraft) persistDraft();
  }

  function getComments(filter) {
    const f = filter || {};
    return state.comments.filter((c) => {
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
    const set = Object.create(null);
    for (let i = 0; i < state.comments.length; i++) {
      set[state.comments[i].author] = true;
    }
    return Object.keys(set).sort((a, b) => a.localeCompare(b, 'es'));
  }

  function exportFeedbackJson(optsExport) {
    const ex = optsExport || {};
    const onlyCurrent = Boolean(ex.onlyCurrentAuthor);
    const currentAuthor = state.author || 'Anónimo';
    const currentSlug = ProjectLoader.stripAccents(currentAuthor);

    const exportedComments = state.comments.filter((c) => {
      if (!onlyCurrent) return true;
      // Exclude untouched inherited comments from previous iterations
      if (c.inheritedFrom) return false;
      return ProjectLoader.stripAccents(c.author) === currentSlug;
    });

    const exportedResolutions = Object.create(null);
    Object.keys(state.resolutions).forEach((cid) => {
      const r = state.resolutions[cid];
      if (!onlyCurrent || ProjectLoader.stripAccents(r.by || '') === currentSlug) {
        exportedResolutions[cid] = r;
      }
    });

    const byCategory = { suggestion: 0, question: 0, blocker: 0, approval: 0 };
    for (let i = 0; i < exportedComments.length; i++) {
      const cat = exportedComments[i].category;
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
        byCategory
      },
      reviewedPaths: Array.from(state.reviewedPaths).sort(),
      deletedIds: Array.from(state.deletedIds).sort(),
      resolutions: exportedResolutions,
      comments: exportedComments
    };
  }

  function importFeedbackPayloads(payloads) {
    let importedFiles = 0;
    let addedComments = 0;
    let updatedComments = 0;
    let updatedResolutions = 0;
    let updatedReviews = 0;
    let skippedInvalid = 0;

    const byId = Object.create(null);
    for (let i = 0; i < state.comments.length; i++) {
      byId[state.comments[i].id] = state.comments[i];
    }

    for (let p = 0; p < (payloads || []).length; p++) {
      const item = payloads[p];
      let data;
      try {
        data = typeof item.data === 'string' ? JSON.parse(item.data.replace(/^\uFEFF/, '')) : item.data;
      } catch {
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
        for (let d = 0; d < data.deletedIds.length; d++) {
          if (typeof data.deletedIds[d] === 'string') {
            state.deletedIds.add(data.deletedIds[d]);
          }
        }
      }
      if (Array.isArray(data.reviewedPaths)) {
        const reviewerName = String(data.reviewer || 'Anónimo').trim() || 'Anónimo';
        for (let r = 0; r < data.reviewedPaths.length; r++) {
          if (typeof data.reviewedPaths[r] === 'string') {
            const rp = data.reviewedPaths[r];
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
        Object.keys(data.resolutions).forEach((cid) => {
          const incRes = data.resolutions[cid];
          if (!incRes || typeof incRes !== 'object') return;
          const curRes = state.resolutions[cid];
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
      for (let c = 0; c < data.comments.length; c++) {
        const inc = data.comments[c];
        if (!inc || !inc.id || typeof inc.text !== 'string') continue;
        if (state.deletedIds.has(String(inc.id))) continue;
        const incAuthor = String(inc.author || data.reviewer || 'Anónimo');
        const normalized = {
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
        if (typeof inc.inheritedFrom === 'string' && inc.inheritedFrom.trim()) {
          normalized.inheritedFrom = inc.inheritedFrom.trim();
        }
        if (inc.carryOver && typeof inc.carryOver === 'object') {
          normalized.carryOver = Object.assign({}, inc.carryOver);
        }

        const existing = byId[normalized.id];
        if (!existing) {
          byId[normalized.id] = normalized;
          state.comments.push(normalized);
          addedComments++;
        } else if (existing.inheritedFrom && !normalized.inheritedFrom) {
          delete existing.inheritedFrom;
          delete existing.carryOver;
          Object.assign(existing, normalized);
          updatedComments++;
        } else if (!existing.inheritedFrom && normalized.inheritedFrom) {
          // Do not downgrade a target-authored/edited comment back to inherited
        } else if ((!existing.carryOver && normalized.carryOver) || String(normalized.updatedAt) > String(existing.updatedAt)) {
          Object.assign(existing, normalized);
          updatedComments++;
        }
      }
    }

    let removedComments = 0;
    if (state.deletedIds.size > 0) {
      const beforePurgeLen = state.comments.length;
      state.comments = state.comments.filter((c) => !state.deletedIds.has(c.id));
      removedComments = beforePurgeLen - state.comments.length;
    }

    const hasChanges = (addedComments + updatedComments + updatedResolutions + removedComments + updatedReviews) > 0;
    persistDraft();
    return {
      importedFiles,
      addedComments,
      updatedComments,
      updatedResolutions,
      removedComments,
      updatedReviews,
      hasChanges,
      skippedInvalid
    };
  }

  function importInheritedBasePayloads(payloads, originIterationId) {
    if (!payloads || payloads.length === 0 || !originIterationId) {
      return { inheritedRoots: 0, inheritedReplies: 0 };
    }
    const sandbox = createManager({ initialAuthor: state.author });
    sandbox.importFeedbackPayloads(payloads);

    const openRoots = sandbox.getComments({ onlyRoot: true, resolution: 'open' });
    const existingIds = new Set(state.comments.map((c) => c.id));
    let inheritedRoots = 0;
    let inheritedReplies = 0;

    for (let i = 0; i < openRoots.length; i++) {
      const root = openRoots[i];
      if (state.deletedIds.has(root.id)) continue;
      if (!existingIds.has(root.id)) {
        const clone = Object.assign({}, root, { inheritedFrom: originIterationId });
        state.comments.push(clone);
        existingIds.add(clone.id);
        inheritedRoots++;
      }
      const replies = sandbox.getReplies(root.id);
      for (let r = 0; r < replies.length; r++) {
        const rp = replies[r];
        if (state.deletedIds.has(rp.id) || existingIds.has(rp.id)) continue;
        const rpClone = Object.assign({}, rp, { inheritedFrom: originIterationId });
        state.comments.push(rpClone);
        existingIds.add(rpClone.id);
        inheritedReplies++;
      }
    }

    // Do NOT mark dirty when carrying over base open threads
    return { inheritedRoots, inheritedReplies };
  }

  function exportMarkdownSummary(optsMd) {
    const o = optsMd || {};
    const lines = ['# Resumen de Feedback y Comentarios', ''];
    if (o.reportMeta && o.reportMeta.title) {
      lines.push(`**Revisión:** ${o.reportMeta.title}`);
    }
    lines.push(`**Total de comentarios:** ${state.comments.length}`);
    lines.push(`**Archivos marcados como revisados:** ${state.reviewedPaths.size}`);
    lines.push('');

    const byFile = Object.create(null);
    for (let i = 0; i < state.comments.length; i++) {
      const c = state.comments[i];
      if (!byFile[c.file]) byFile[c.file] = [];
      byFile[c.file].push(c);
    }

    const files = Object.keys(byFile).sort();
    if (files.length === 0) {
      lines.push('_No hay comentarios registrados todavía._');
      return lines.join('\n');
    }

    for (let f = 0; f < files.length; f++) {
      const fp = files[f];
      lines.push(`## 📄 ${fp}`);
      lines.push('');
      const list = byFile[fp];
      for (let j = 0; j < list.length; j++) {
        const cm = list[j];
        const catLabel = (CATEGORIES[cm.category] || CATEGORIES.suggestion).label;
        const loc = cm.lineNumber ? ` (Línea ${cm.lineNumber})` : ' (Comentario general)';
        lines.push(`- **[${catLabel}]** _${cm.author}_${loc}: ${cm.text}`);
        if (cm.excerpt) {
          lines.push(`  > \`${cm.excerpt}\``);
        }
      }
      lines.push('');
    }
    return lines.join('\n');
  }

  function buildStatusSummary(files, reportMeta) {
    const fileList = files || [];
    const rows = [];
    const totals = {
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
    const reviewerSet = Object.create(null);

    for (let i = 0; i < fileList.length; i++) {
      const f = fileList[i];
      const fc = getComments({ onlyRoot: true }).filter(
        (cm) => cm.file === f.path || (f.oldPath && cm.file === f.oldPath)
      );
      const counts = { blocker: 0, question: 0, suggestion: 0, approval: 0, resolved: 0, total: fc.length };
      for (let j = 0; j < fc.length; j++) {
        const cm = fc[j];
        if (cm.author) reviewerSet[cm.author] = true;
        if (isCommentResolved(cm.id)) {
          counts.resolved++;
          totals.resolvedComments++;
        } else {
          const cat = cm.category;
          if (Object.prototype.hasOwnProperty.call(counts, cat)) counts[cat]++;
        }
      }
      const reviewers = getReviewersForPath(f.path);
      reviewers.forEach((rv) => { reviewerSet[rv] = true; });
      if (reviewers.length > 0 || isReviewed(f.path)) totals.reviewedFilesCount++;

      let semaphore;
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
        reviewers,
        counts,
        semaphore
      });
    }

    totals.uniqueReviewers = Object.keys(reviewerSet).sort((a, b) => a.localeCompare(b, 'es'));
    return {
      generatedAt: new Date().toISOString(),
      reportMeta: reportMeta || {},
      totals,
      rows
    };
  }

  function exportAiRevisionPack(optsAi) {
    const o = optsAi || {};
    const onlyOpen = o.onlyOpen !== false;
    const includeApprovals = Boolean(o.includeApprovals);
    const includeProtocol = o.includeProtocol !== false;
    const format = o.format === 'json' ? 'json' : 'markdown';
    const targetIter = (o.reportMeta && o.reportMeta.iterationLabel) || 'iteracion_N';
    const severityRank = { blocker: 0, question: 1, suggestion: 2, approval: 3 };
    const severityTag = {
      blocker: 'BLOQUEANTE',
      question: 'DUDA',
      suggestion: 'SUGERENCIA',
      approval: 'APROBADO'
    };

    const roots = state.comments.filter((c) => {
      if (c.parentId) return false;
      if (onlyOpen && isCommentResolved(c.id)) return false;
      if (!includeApprovals && c.category === 'approval') return false;
      return true;
    });

    const byFile = Object.create(null);
    for (let i = 0; i < roots.length; i++) {
      const cm = roots[i];
      const fp = cm.file || '(sin archivo)';
      if (!byFile[fp]) byFile[fp] = [];
      byFile[fp].push(cm);
    }

    const fileNames = Object.keys(byFile).sort();
    const structuredFiles = fileNames.map((fp) => {
      const items = byFile[fp].slice().sort((a, b) => {
        const ra = Object.prototype.hasOwnProperty.call(severityRank, a.category) ? severityRank[a.category] : 9;
        const rb = Object.prototype.hasOwnProperty.call(severityRank, b.category) ? severityRank[b.category] : 9;
        if (ra !== rb) return ra - rb;
        return (a.lineNumber || 0) - (b.lineNumber || 0);
      });

      return {
        file: fp,
        threads: items.map((c) => {
          const anch = c.anchor || null;
          const replies = getReplies(c.id).map((rp) => ({
            id: rp.id,
            author: rp.author,
            origin: inferOrigin(rp.origin, rp.author),
            round: normalizeRound(rp.round),
            text: rp.text,
            createdAt: rp.createdAt
          }));
          return {
            commentId: c.id,
            category: c.category,
            severity: severityTag[c.category] || c.category.toUpperCase(),
            resolved: isCommentResolved(c.id),
            inheritedFrom: c.inheritedFrom || null,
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
            replies
          };
        })
      };
    });

    if (format === 'json') {
      return JSON.stringify({
        schemaVersion: '1.2',
        generatedAt: new Date().toISOString(),
        reportMeta: o.reportMeta || {},
        onlyOpen,
        includeApprovals,
        totalThreads: roots.length,
        files: structuredFiles
      }, null, 2);
    }

    const lines = ['# Paquete de Revisión para Asistente IA', ''];
    if (o.reportMeta && o.reportMeta.projectName) {
      lines.push(`**Proyecto:** ${o.reportMeta.projectName}`);
    }
    if (o.reportMeta && o.reportMeta.iterationLabel) {
      lines.push(`**Iteración origen:** ${o.reportMeta.iterationLabel}`);
    } else if (o.reportMeta && o.reportMeta.title) {
      lines.push(`**Revisión:** ${o.reportMeta.title}`);
    }
    lines.push(`**Fecha:** ${new Date().toISOString().slice(0, 10)}`);
    lines.push(`**Hilos incluidos:** ${roots.length}${onlyOpen ? ' (solo pendientes)' : ' (todos)'}`);
    lines.push('');

    if (includeProtocol) {
      lines.push('## Protocolo para el Asistente IA');
      lines.push('');
      lines.push(`1. Crea una nueva iteración (\`new-iteration\`) partiendo de \`${targetIter}\` y aplica allí los cambios solicitados en hilos **BLOQUEANTE** y **SUGERENCIA**.`);
      lines.push('2. Cuando un hilo incluya un bloque **Cambio propuesto (`originalText` -> `proposedText`)**, prioriza aplicar esa redacción exacta salvo que exista una respuesta posterior en el hilo indicando otro ajuste.');
      lines.push('3. **No inventes respuestas** a los hilos marcados como **DUDA**: deja constancia de la pregunta pendiente para decisión humana.');
      lines.push('4. Genera o actualiza `<nueva_iteracion>/feedback/feedback_ai_assistant.json` (`schemaVersion: "1.2"`) con una respuesta (`parentId` = `commentId`) explicando cada cambio aplicado, **sin** añadir entradas en `resolutions` como `resolved` (la validación final la hacen los revisores humanos en la nueva iteración).');
      lines.push('');
    }

    if (structuredFiles.length === 0) {
      lines.push('_No hay hilos pendientes que requieran acción según los filtros seleccionados._');
      return lines.join('\n');
    }

    for (let fi = 0; fi < structuredFiles.length; fi++) {
      const fObj = structuredFiles[fi];
      lines.push(`## 📄 \`${fObj.file}\``);
      lines.push('');
      for (let ti = 0; ti < fObj.threads.length; ti++) {
        const th = fObj.threads[ti];
        const loc = th.lineNumber ? `Línea ${th.lineNumber}${th.side === 'before' ? ' (base)' : ''}` : 'Nivel archivo';
        const originTag = th.inheritedFrom ? ` · heredado de \`${th.inheritedFrom}\`` : '';
        lines.push(`### [${th.severity}] \`${th.commentId}\` · ${loc} · por **${th.author}**${originTag}`);
        if (th.sectionHeading) lines.push(`- **Sección:** \`${th.sectionHeading}\``);
        if (th.quote && th.quote.exact) {
          const ctx = th.quote.prefix || th.quote.suffix ? ` (contexto: \`...${th.quote.prefix}[${th.quote.exact}]${th.quote.suffix}...\`)` : '';
          lines.push(`- **Texto seleccionado:** \`"${th.quote.exact}"\`${ctx}`);
        } else if (th.exactText) {
          lines.push(`- **Línea de referencia:** \`${th.exactText}\``);
        }
        lines.push(`- **Comentario:** ${th.text}`);
        if (th.suggestion && th.suggestion.proposedText) {
          lines.push('- **Cambio propuesto:**');
          lines.push(`  - Original: \`${th.suggestion.originalText}\``);
          lines.push(`  - Propuesto: \`${th.suggestion.proposedText}\``);
        }
        if (th.replies.length > 0) {
          lines.push('- **Respuestas en hilo:**');
          for (let ri = 0; ri < th.replies.length; ri++) {
            const rp = th.replies[ri];
            lines.push(`  - **${rp.author}:** ${rp.text}`);
          }
        }
        lines.push('');
      }
    }
    return lines.join('\n');
  }

  return {
    setAuthor,
    getAuthor,
    addComment,
    addReply,
    getReplies,
    setCommentResolution,
    getCommentResolution,
    isCommentResolved,
    updateComment,
    deleteComment,
    toggleReviewed,
    isReviewed,
    getReviewersForPath,
    getReviewedPaths: () => Array.from(state.reviewedPaths),
    isDirty,
    getDirtyCount,
    markSaved,
    clearAll,
    restoreDraft,
    setStorageKey,
    peekDraft,
    clearDraft,
    applyDraft,
    getOpenBlockers,
    getComments,
    getAuthors,
    getLoadedFiles: () => state.loadedFiles.slice(),
    exportFeedbackJson,
    importFeedbackPayloads,
    importInheritedBasePayloads,
    exportMarkdownSummary,
    buildStatusSummary,
    exportAiRevisionPack
  };
}

function csvCell(val) {
  let s = String(val == null ? '' : val);
  if (typeof val !== 'number' && /(?:^[\t\r\n]|^[\s\u0000-\u001f]*[=+\-@])/.test(s)) {
    s = `'${s}`;
  }
  return `"${s.replace(/"/g, '""')}"`;
}

function exportStatusSummaryCsv(summary) {
  const statusMap = {
    modified: 'Modificado',
    renamed: 'Renombrado',
    added: 'Añadido',
    deleted: 'Eliminado',
    unchanged: 'Sin cambios',
    baseline: 'Base'
  };
  const lines = [
    ['Semáforo', 'Archivo', 'Estado Documento', 'Líneas +', 'Líneas -', 'Revisado por', 'Nº Revisores', 'Bloqueantes', 'Dudas', 'Sugerencias', 'Aprobados', 'Resueltos', 'Total Hilos']
      .map(csvCell).join(';')
  ];
  (summary.rows || []).forEach((r) => {
    lines.push([
      `${r.semaphore.icon} ${r.semaphore.label}`,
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
  const statusMap = {
    modified: 'Modificado',
    renamed: 'Renombrado',
    added: 'Añadido',
    deleted: 'Eliminado',
    unchanged: 'Sin cambios',
    baseline: 'Base'
  };
  const t = summary.totals;
  const meta = summary.reportMeta || {};
  const lines = [
    '# Acta de Revisión Documental',
    '',
    `**Título:** ${meta.title || 'Revisión de cambios'}`
  ];
  if (meta.projectName) lines.push(`**Proyecto:** ${meta.projectName}`);
  if (meta.iterationLabel) lines.push(`**Iteración:** ${meta.iterationLabel}`);
  if (meta.iterationStatusLabel) lines.push(`**Estado iteración:** ${meta.iterationStatusLabel}`);
  lines.push(
    `**Fecha:** ${String(summary.generatedAt || '').slice(0, 10)}`,
    `**Participantes:** ${t.uniqueReviewers.length ? t.uniqueReviewers.join(', ') : 'Sin participantes registrados'}`,
    `**Resumen:** ${t.totalFiles} archivos (${t.readyFiles} listos, ${t.blockerFiles} con bloqueantes, ${t.questionFiles} con dudas, ${t.suggestionFiles} con sugerencias) · ${t.totalComments} hilos (${t.resolvedComments || 0} resueltos).`,
    '',
    '| Semáforo | Archivo | Estado | Revisado por | Bloq. | Dudas | Sug. | Aprob. | Resueltos |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |'
  );
  (summary.rows || []).forEach((r) => {
    lines.push(
      `| ${r.semaphore.icon} ${r.semaphore.label} | \`${r.path}\` | ${statusMap[r.status] || r.status} | ${r.reviewers.length ? r.reviewers.join(', ') : '—'} | ${r.counts.blocker} | ${r.counts.question} | ${r.counts.suggestion} | ${r.counts.approval} | ${r.counts.resolved} |`
    );
  });

  const critical = (allComments || []).filter((c) => {
    if (c.parentId) return false;
    if (typeof isResolvedFn === 'function' && isResolvedFn(c.id)) return false;
    return c.category === 'blocker' || c.category === 'question';
  });
  if (critical.length > 0) {
    lines.push('', '## Puntos críticos abiertos (Bloqueantes y Dudas)', '');
    critical.forEach((c) => {
      const badge = c.category === 'blocker' ? '🔴 Bloqueante' : '🟣 Duda';
      const loc = c.lineNumber ? ` (L${c.lineNumber})` : '';
      lines.push(`- **[${badge}]** \`${c.file}\`${loc} — _${c.author}_: ${c.text}`);
    });
  }
  return lines.join('\n');
}

function exportCriticMarkup(file, comments, relocMap, options) {
  if (!file) return '';
  const opts = options || {};
  const onlyOpen = opts.onlyOpen !== false;
  const isResolvedFn = typeof opts.isResolvedFn === 'function' ? opts.isResolvedFn : null;
  const ops = file.ops || DiffEngine.diffLines(file.oldText || '', file.newText || '');
  const rootComments = (comments || []).filter((c) => {
    if (c.parentId) return false;
    if (onlyOpen && isResolvedFn && isResolvedFn(c.id)) return false;
    return true;
  });

  const fileHeaderComments = [];
  const byAfterLine = Object.create(null);
  const byBeforeLine = Object.create(null);

  rootComments.forEach((c) => {
    const r = relocMap && relocMap[c.id];
    const side = r && r.side ? r.side : c.side;
    const ln = r && r.lineNumber ? r.lineNumber : c.lineNumber;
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
    const tag = (CATEGORIES[c.category] ? CATEGORIES[c.category].label : c.category).toUpperCase();
    let msg = c.text || '';
    if (c.suggestion && c.suggestion.proposedText) {
      msg += `${msg ? ' | ' : ''}Propuesta: "${c.suggestion.proposedText}"`;
    }
    return `{>>${c.author} [${tag}]: ${msg.replace(/<<|>>/g, '')}<<}`;
  }

  function attachLineComments(lineText, lineComments) {
    if (!lineComments || lineComments.length === 0) return lineText;
    let result = lineText;
    const suffixTags = [];
    lineComments.forEach((c) => {
      const qExact = c.anchor && c.anchor.quote && c.anchor.quote.exact;
      const tag = formatCommentTag(c);
      if (qExact && result.indexOf(qExact) !== -1 && result.indexOf(`{==${qExact}==}`) === -1) {
        result = result.replace(qExact, `{==${qExact}==}${tag}`);
      } else {
        suffixTags.push(tag);
      }
    });
    if (suffixTags.length > 0) result += ` ${suffixTags.join(' ')}`;
    return result;
  }

  const lines = [];
  fileHeaderComments.forEach((c) => {
    const lbl = ((CATEGORIES[c.category] && CATEGORIES[c.category].label) || c.category).toUpperCase();
    lines.push(`{>>[Archivo] ${c.author} [${lbl}]: ${(c.text || '').replace(/<<|>>/g, '')}<<}`);
  });

  let idx = 0;
  while (idx < ops.length) {
    const op = ops[idx];
    if (op.type === 'equal') {
      const eqComments = (byAfterLine[op.newLine] || []).concat(byBeforeLine[op.oldLine] || []);
      lines.push(attachLineComments(op.text, eqComments));
      idx++;
    } else if (op.type === 'delete') {
      const dels = [];
      const inss = [];
      while (idx < ops.length && ops[idx].type === 'delete') { dels.push(ops[idx]); idx++; }
      while (idx < ops.length && ops[idx].type === 'insert') { inss.push(ops[idx]); idx++; }
      const paired = Math.min(dels.length, inss.length);
      for (let p = 0; p < paired; p++) {
        let sub = `{~~${dels[p].text}~>${inss[p].text}~~}`;
        const pComments = (byBeforeLine[dels[p].oldLine] || []).concat(byAfterLine[inss[p].newLine] || []);
        if (pComments.length > 0) sub += ` ${pComments.map(formatCommentTag).join(' ')}`;
        lines.push(sub);
      }
      for (let d = paired; d < dels.length; d++) {
        let delStr = `{--${dels[d].text}--}`;
        const dComments = byBeforeLine[dels[d].oldLine] || [];
        if (dComments.length > 0) delStr += ` ${dComments.map(formatCommentTag).join(' ')}`;
        lines.push(delStr);
      }
      for (let ins = paired; ins < inss.length; ins++) {
        let insStr = `{++${inss[ins].text}++}`;
        const iComments = byAfterLine[inss[ins].newLine] || [];
        if (iComments.length > 0) insStr += ` ${iComments.map(formatCommentTag).join(' ')}`;
        lines.push(insStr);
      }
    } else {
      let addStr = `{++${op.text}++}`;
      const aComments = byAfterLine[op.newLine] || [];
      if (aComments.length > 0) addStr += ` ${aComments.map(formatCommentTag).join(' ')}`;
      lines.push(addStr);
      idx++;
    }
  }

  return lines.join('\n');
}

export const FeedbackManager = {
  CATEGORIES,
  AUTHOR_STORAGE_KEY,
  resolveInitialAuthor,
  slugifyAuthor,
  buildFeedbackFilename,
  exportStatusSummaryCsv,
  exportStatusSummaryMarkdown,
  exportCriticMarkup,
  createManager
};
