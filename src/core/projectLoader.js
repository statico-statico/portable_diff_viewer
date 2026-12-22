/* ========================================================================
 * PROJECT LOADER (Projects & Iterations Workspace Discovery + Browser IO)
 * ======================================================================== */

import { DiffEngine } from './diffEngine.js';
import { IterationModel } from './iterationModel.js';
import { PerfLogger } from '../utils/perfLogger.js';

const FEEDBACK_ALIASES = ['feedback', 'comentarios', 'comments', 'reviews'];
const PROJECTS_WRAPPER_ALIASES = ['proyectos', 'projects'];
const IGNORED_SEGMENTS = new Set([
  '.git',
  '.github',
  'node_modules',
  'dist',
  'src',
  'tests',
  'scripts',
  '.ds_store',
  'thumbs.db',
  'desktop.ini'
]);

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|ico|svg)$/i;
const IMAGE_MIME_MAP = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml'
};
const BINARY_EXT_RE = /\.(svgz|pdf|zip|rar|7z|tar|gz|exe|dll|so|dylib|bin|docx|xlsx|pptx|odt|ods|mp3|mp4|wav|avi|mov|woff|woff2|ttf|eot)$/i;
const MARKDOWN_EXT_RE = /\.(md|markdown|mdx)$/i;
const TEXT_EXT_RE = /\.(md|markdown|mdx|txt|csv|tsv|json|yml|yaml|xml|html|htm|css|js|mjs|ts|ini|conf|log|cmd|sh|ps1)$/i;

function normalizePath(p) {
  return String(p || '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

function stripAccents(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function isIgnoredPath(path) {
  const norm = normalizePath(path);
  const parts = norm.split('/');
  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i].toLowerCase();
    if (IGNORED_SEGMENTS.has(seg)) return true;
  }
  return BINARY_EXT_RE.test(norm);
}

function isBinaryContent(str) {
  return typeof str === 'string' && str.indexOf('\u0000') !== -1;
}

function isMarkdownFile(path) {
  return MARKDOWN_EXT_RE.test(String(path || ''));
}

function isImageFile(path) {
  return IMAGE_EXT_RE.test(String(path || ''));
}

function isSupportedTextFile(path) {
  return TEXT_EXT_RE.test(String(path || ''));
}

function imageMimeForPath(path) {
  const m = String(path || '').toLowerCase().match(/\.([a-z0-9]+)$/);
  return (m && IMAGE_MIME_MAP[m[1]]) || 'application/octet-stream';
}

function readFileAsDataUrl(file, relPath) {
  return new Promise((resolve) => {
    if (typeof FileReader !== 'function') {
      resolve(null);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      let res = typeof reader.result === 'string' ? reader.result : '';
      if (!res) { resolve(null); return; }
      if (res.indexOf('data:application/octet-stream;') === 0 || res.indexOf('data:;base64,') === 0) {
        const mime = imageMimeForPath(relPath);
        const commaIdx = res.indexOf(',');
        if (commaIdx !== -1) {
          res = `data:${mime};base64,${res.slice(commaIdx + 1)}`;
        }
      }
      resolve(res);
    };
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

function prettifySlug(name) {
  const raw = String(name || '').trim();
  if (!raw) return 'Proyecto';
  return raw
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^\w/, (c) => c.toUpperCase());
}

function normalizeProjectMeta(rawJson, projectId) {
  let parsed = null;
  if (typeof rawJson === 'string') {
    try {
      parsed = JSON.parse(rawJson.replace(/^\uFEFF/, ''));
    } catch {
      parsed = null;
    }
  } else if (rawJson && typeof rawJson === 'object') {
    parsed = rawJson;
  }
  const obj = parsed && typeof parsed === 'object' ? parsed : {};
  return {
    schemaVersion: '2.0',
    name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : prettifySlug(projectId),
    description: typeof obj.description === 'string' ? obj.description : '',
    createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : ''
  };
}

function hasIterationSubdirAtRoot(entries) {
  for (let i = 0; i < entries.length; i++) {
    const rel = entries[i].relativePath;
    const slash = rel.indexOf('/');
    if (slash === -1) continue;
    const top = rel.slice(0, slash);
    if (IterationModel.parseIterationFolderName(top)) return true;
  }
  return false;
}

const IO_CONCURRENCY = 12;
const MAX_FILE_BYTES = 5 * 1024 * 1024;

async function runWithConcurrency(items, limit, worker) {
  const list = items || [];
  if (list.length === 0) return [];
  const results = new Array(list.length);
  const workerCount = Math.min(Math.max(1, limit || IO_CONCURRENCY), list.length);
  let nextIdx = 0;

  async function runOne() {
    while (nextIdx < list.length) {
      const idx = nextIdx++;
      results[idx] = await worker(list[idx], idx);
    }
  }

  const workers = new Array(workerCount);
  for (let i = 0; i < workerCount; i++) workers[i] = runOne();
  await Promise.all(workers);
  return results;
}

function resolveRelativeAssetPath(docPath, rawSrc) {
  let clean = String(rawSrc || '').trim().split('#')[0].split('?')[0].replace(/\\/g, '/');
  try { clean = decodeURIComponent(clean); } catch {}
  if (!clean) return '';
  if (clean.charAt(0) === '/') return clean.replace(/^\/+/, '');
  let docDir = '';
  const dNorm = String(docPath || '').replace(/\\/g, '/');
  const lastSlash = dNorm.lastIndexOf('/');
  if (lastSlash !== -1) docDir = dNorm.slice(0, lastSlash);
  const combined = docDir ? `${docDir}/${clean}` : clean;
  const parts = combined.split('/');
  const stack = [];
  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i];
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (stack.length > 0 && stack[stack.length - 1] !== '..') stack.pop();
      else stack.push('..');
    } else {
      stack.push(seg);
    }
  }
  return stack.join('/');
}

function extractReferencedAssetPaths(docPath, text) {
  if (!text) return [];
  const found = new Set();
  const srcStr = String(text);
  const mdRe = /!\[[^\]]*\]\(\s*<?([^>\s)]+)>?(?:\s+["'][^"']*["'])?\s*\)/g;
  const htmlRe = /<img[^>]+src=["']([^"']+)["']/gi;
  let m;
  function pushRaw(raw) {
    if (!raw) return;
    const lower = raw.toLowerCase();
    if (/^(?:https?:|data:|javascript:|vbscript:)/.test(lower)) return;
    const resolved = resolveRelativeAssetPath(docPath, raw);
    if (!resolved) return;
    found.add(resolved);
    const noParent = resolved.replace(/^(\.\.\/)+/, '');
    if (noParent) found.add(noParent);
  }
  while ((m = mdRe.exec(srcStr)) !== null) pushRaw(m[1]);
  while ((m = htmlRe.exec(srcStr)) !== null) pushRaw(m[1]);
  return Array.from(found);
}

function getFileFromEntry(entry) {
  return new Promise((resolve) => {
    if (!entry || typeof entry.file !== 'function') {
      resolve(null);
      return;
    }
    entry.file((file) => resolve(file), () => resolve(null));
  });
}

async function loadAssetFromDescriptor(desc, relPath) {
  if (!desc) return null;
  let file = desc.assetFile || null;
  if (!file && desc.assetHandle && typeof desc.assetHandle.getFile === 'function') {
    try { file = await desc.assetHandle.getFile(); } catch { file = null; }
  }
  if (!file && desc.assetEntry) {
    file = await getFileFromEntry(desc.assetEntry);
  }
  if (!file || file.size > MAX_FILE_BYTES) return null;
  return readFileAsDataUrl(file, relPath);
}

function attachLazyAsset(loadersMap, relPath, item) {
  if (!item.assetHandle && !item.assetEntry && !item.assetFile) return;
  loadersMap[relPath] = {
    assetHandle: item.assetHandle || null,
    assetEntry: item.assetEntry || null,
    assetFile: item.assetFile || null
  };
}

function copyAssetMeta(item) {
  return {
    isAsset: Boolean(item.isAsset),
    dataUrl: item.dataUrl || null,
    assetHandle: item.assetHandle || null,
    assetEntry: item.assetEntry || null,
    assetFile: item.assetFile || null
  };
}

async function loadAssetsForDocument({ docPath, oldDocPath, oldText, newText, baseIteration, targetIteration, project }) {
  const candidates = Array.from(new Set(
    extractReferencedAssetPaths(oldDocPath || docPath, oldText).concat(extractReferencedAssetPaths(docPath, newText))
  ));
  if (candidates.length === 0) return false;

  const tasks = [];
  function queueFromContainer(assetsMap, loadersMap, relPath) {
    if (!assetsMap || !loadersMap) return;
    if (assetsMap[relPath]) return;
    const desc = loadersMap[relPath];
    if (!desc) return;
    tasks.push({ assetsMap, loadersMap, relPath, desc });
  }

  for (let i = 0; i < candidates.length; i++) {
    const p = candidates[i];
    if (baseIteration) queueFromContainer(baseIteration.assets, baseIteration.assetLoaders, p);
    if (targetIteration) queueFromContainer(targetIteration.assets, targetIteration.assetLoaders, p);
    if (project) queueFromContainer(project.sharedAssets, project.sharedAssetLoaders, p);
  }
  if (tasks.length === 0) return false;

  const perfTimer = PerfLogger.start('io.lazyLoadDocAssets', { count: tasks.length, path: docPath });
  let loadedAny = false;
  await runWithConcurrency(tasks, 8, async (task) => {
    const dataUrl = await loadAssetFromDescriptor(task.desc, task.relPath);
    if (dataUrl) {
      task.assetsMap[task.relPath] = dataUrl;
      delete task.loadersMap[task.relPath];
      loadedAny = true;
    }
  });
  if (perfTimer) perfTimer.end({ loadedAny });
  return loadedAny;
}

async function hydrateProjectAssetsForSnapshot(project, { includeAllIterations, selectedBaseId, selectedTargetId }) {
  if (!project) return project;
  const targetIterIds = includeAllIterations
    ? new Set((project.iterations || []).map((it) => it.id))
    : new Set([selectedBaseId, selectedTargetId].filter(Boolean));

  const sharedAssets = Object.assign(Object.create(null), project.sharedAssets || {});
  const sharedLoaders = project.sharedAssetLoaders || {};
  const tasks = [];

  Object.keys(sharedLoaders).forEach((rel) => {
    if (!sharedAssets[rel]) {
      tasks.push({ target: sharedAssets, rel, desc: sharedLoaders[rel] });
    }
  });

  const hydratedIterations = (project.iterations || []).map((it) => {
    const assets = Object.assign(Object.create(null), it.assets || {});
    if (targetIterIds.has(it.id) && it.assetLoaders) {
      Object.keys(it.assetLoaders).forEach((rel) => {
        if (!assets[rel]) {
          tasks.push({ target: assets, rel, desc: it.assetLoaders[rel] });
        }
      });
    }
    return { ...it, assets };
  });

  if (tasks.length > 0) {
    const perfTimer = PerfLogger.start('io.hydrateSnapshotAssets', { count: tasks.length });
    await runWithConcurrency(tasks, 8, async (task) => {
      const dataUrl = await loadAssetFromDescriptor(task.desc, task.rel);
      if (dataUrl) task.target[task.rel] = dataUrl;
    });
    if (perfTimer) perfTimer.end();
  }

  return { ...project, sharedAssets, iterations: hydratedIterations };
}

function buildProjectFromEntries(projectId, projectEntries, dirSegments) {
  let projectMetaRaw = null;
  const iterBuckets = Object.create(null);
  const sharedAssets = Object.create(null);
  const sharedAssetLoaders = Object.create(null);

  for (let i = 0; i < projectEntries.length; i++) {
    const item = projectEntries[i];
    const rel = item.relativePath;
    const slash = rel.indexOf('/');

    if (slash === -1) {
      if (rel.toLowerCase() === 'project.json' && !isBinaryContent(item.text)) {
        projectMetaRaw = item.text;
      } else if (item.isAsset) {
        if (item.dataUrl) sharedAssets[rel] = item.dataUrl;
        else attachLazyAsset(sharedAssetLoaders, rel, item);
      }
      continue;
    }

    const topFolder = rel.slice(0, slash);
    const restPath = rel.slice(slash + 1);
    if (!restPath) continue;

    const iterInfo = IterationModel.parseIterationFolderName(topFolder);
    if (iterInfo) {
      if (!iterBuckets[topFolder]) {
        iterBuckets[topFolder] = {
          id: topFolder,
          number: iterInfo.number,
          metaRaw: null,
          textMap: Object.create(null),
          assets: Object.create(null),
          assetLoaders: Object.create(null),
          feedbackJsonEntries: []
        };
      }
      const bucket = iterBuckets[topFolder];

      if (restPath.toLowerCase() === 'iteration.json' && !isBinaryContent(item.text)) {
        bucket.metaRaw = item.text;
        continue;
      }

      const subSlash = restPath.indexOf('/');
      if (subSlash !== -1) {
        const subTop = restPath.slice(0, subSlash);
        const subRest = restPath.slice(subSlash + 1);
        if (FEEDBACK_ALIASES.indexOf(stripAccents(subTop)) !== -1) {
          if (/\.json$/i.test(subRest) && !isBinaryContent(item.text)) {
            bucket.feedbackJsonEntries.push({ filename: subRest, rawText: item.text });
          }
          continue;
        }
      }

      if (item.isAsset) {
        if (item.dataUrl) bucket.assets[restPath] = item.dataUrl;
        else attachLazyAsset(bucket.assetLoaders, restPath, item);
      } else if (!isBinaryContent(item.text) && isSupportedTextFile(restPath)) {
        bucket.textMap[restPath] = item.text;
      }
    } else if (item.isAsset) {
      if (item.dataUrl) sharedAssets[rel] = item.dataUrl;
      else attachLazyAsset(sharedAssetLoaders, rel, item);
    }
  }

  const iterations = IterationModel.sortIterations(
    Object.keys(iterBuckets).map((folderId) => {
      const b = iterBuckets[folderId];
      const meta = IterationModel.normalizeIterationMeta(b.metaRaw, folderId, b.number);
      return {
        id: folderId,
        number: meta.number,
        meta,
        textMap: b.textMap,
        assets: b.assets,
        assetLoaders: b.assetLoaders,
        feedbackJsonEntries: b.feedbackJsonEntries.sort((a, bEntry) => a.filename.localeCompare(bEntry.filename, 'es'))
      };
    })
  );

  const meta = normalizeProjectMeta(projectMetaRaw, projectId);
  return {
    id: projectId,
    name: meta.name,
    description: meta.description,
    meta,
    dirSegments: dirSegments || [],
    sharedAssets,
    sharedAssetLoaders,
    iterations
  };
}

function collectProjectsUnder(entries, baseDirSegments) {
  const byFolder = Object.create(null);
  for (let i = 0; i < entries.length; i++) {
    const item = entries[i];
    const slash = item.relativePath.indexOf('/');
    if (slash === -1) continue;
    const top = item.relativePath.slice(0, slash);
    const rest = item.relativePath.slice(slash + 1);
    if (!rest) continue;
    if (!byFolder[top]) byFolder[top] = [];
    byFolder[top].push(Object.assign({ relativePath: rest, text: item.text }, copyAssetMeta(item)));
  }

  const projects = [];
  const folderNames = Object.keys(byFolder).sort((a, b) => a.localeCompare(b, 'es'));
  for (let k = 0; k < folderNames.length; k++) {
    const fname = folderNames[k];
    const subEntries = byFolder[fname];
    if (!hasIterationSubdirAtRoot(subEntries)) continue;
    const proj = buildProjectFromEntries(fname, subEntries, baseDirSegments.concat([fname]));
    if (proj.iterations.length > 0) {
      projects.push(proj);
    }
  }
  return projects;
}

function classifyWorkspaceEntries(entries) {
  const perfTimer = PerfLogger.start('io.classifyWorkspaceEntries', { entries: (entries || []).length });
  let cleaned = [];
  for (let i = 0; i < (entries || []).length; i++) {
    const e = entries[i];
    const p = normalizePath(e.relativePath);
    if (!p || isIgnoredPath(p)) continue;
    cleaned.push(Object.assign({
      relativePath: p,
      text: e.text
    }, copyAssetMeta(e)));
  }

  if (cleaned.length === 0) {
    if (perfTimer) perfTimer.end({ ok: false });
    return {
      ok: false,
      error: 'No se encontraron iteraciones (ej. iteracion_1/, iteracion_2/) dentro de la carpeta seleccionada.'
    };
  }

  // Strip a single common root folder if present (typical for webkitdirectory / drag-drop)
  let workspaceName = '';
  let strippedRootPrefix = '';
  const firstSlash = cleaned[0].relativePath.indexOf('/');
  if (firstSlash !== -1) {
    const candidate = cleaned[0].relativePath.slice(0, firstSlash);
    const candIsIteration = Boolean(IterationModel.parseIterationFolderName(candidate));
    const candIsProjectsWrapper = PROJECTS_WRAPPER_ALIASES.indexOf(stripAccents(candidate)) !== -1;
    if (!candIsIteration && !candIsProjectsWrapper) {
      const allShare = cleaned.every((item) => item.relativePath.indexOf(`${candidate}/`) === 0);
      if (allShare) {
        workspaceName = candidate;
        strippedRootPrefix = `${candidate}/`;
        cleaned = cleaned.map((item) => Object.assign({
          relativePath: item.relativePath.slice(candidate.length + 1),
          text: item.text
        }, copyAssetMeta(item)));
      }
    }
  }

  // Case 1: User selected a single project folder directly containing iteracion_1/, iteracion_2/...
  if (hasIterationSubdirAtRoot(cleaned)) {
    const proj = buildProjectFromEntries(workspaceName || 'proyecto', cleaned, []);
    if (proj.iterations.length > 0) {
      if (perfTimer) perfTimer.end({ ok: true, mode: 'single-project', projects: 1, iterations: proj.iterations.length });
      return {
        ok: true,
        mode: 'single-project',
        workspaceName: proj.name,
        strippedRootPrefix,
        projects: [proj]
      };
    }
  }

  // Case 2: Check top-level wrapper folder named proyectos/ or projects/
  const wrapperBuckets = Object.create(null);
  for (let i = 0; i < cleaned.length; i++) {
    const rel = cleaned[i].relativePath;
    const slash = rel.indexOf('/');
    if (slash === -1) continue;
    const top = rel.slice(0, slash);
    const rest = rel.slice(slash + 1);
    if (PROJECTS_WRAPPER_ALIASES.indexOf(stripAccents(top)) !== -1 && rest) {
      if (!wrapperBuckets[top]) wrapperBuckets[top] = [];
      wrapperBuckets[top].push(Object.assign({
        relativePath: rest,
        text: cleaned[i].text
      }, copyAssetMeta(cleaned[i])));
    }
  }

  const wrapperNames = Object.keys(wrapperBuckets);
  for (let w = 0; w < wrapperNames.length; w++) {
    const wName = wrapperNames[w];
    const nestedProjects = collectProjectsUnder(wrapperBuckets[wName], [wName]);
    if (nestedProjects.length > 0) {
      if (perfTimer) perfTimer.end({ ok: true, mode: 'multi-project', projects: nestedProjects.length });
      return {
        ok: true,
        mode: 'multi-project',
        workspaceName: workspaceName || prettifySlug(wName),
        strippedRootPrefix,
        projects: nestedProjects
      };
    }
  }

  // Case 3: User selected a multi-project folder directly containing proyecto_A/iteracion_1/, proyecto_B/iteracion_1/...
  const directProjects = collectProjectsUnder(cleaned, []);
  if (directProjects.length > 0) {
    if (perfTimer) perfTimer.end({ ok: true, mode: 'multi-project', projects: directProjects.length });
    return {
      ok: true,
      mode: 'multi-project',
      workspaceName: workspaceName || 'Proyectos',
      strippedRootPrefix,
      projects: directProjects
    };
  }

  if (perfTimer) perfTimer.end({ ok: false });
  return {
    ok: false,
    error: 'No se encontraron iteraciones (ej. iteracion_1/, iteracion_2/) dentro de la carpeta seleccionada.'
  };
}

function buildRenameProfile(text) {
  const trimmed = String(text || '').trim();
  const sample = trimmed.slice(0, 12000);
  const tokens = sample ? DiffEngine.tokenizeWords(sample) : [];
  const counts = new Map();
  let totalNonWsChars = 0;
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (!tok.trim()) continue;
    counts.set(tok, (counts.get(tok) || 0) + 1);
    totalNonWsChars += tok.length;
  }
  return { trimmed, sample, counts, totalNonWsChars };
}

function tokenDiceUpperBound(profA, profB) {
  const total = profA.totalNonWsChars + profB.totalNonWsChars;
  if (total === 0) return profA.sample === profB.sample ? 1 : 0.5;
  const small = profA.counts.size <= profB.counts.size ? profA.counts : profB.counts;
  const large = small === profA.counts ? profB.counts : profA.counts;
  let sharedChars = 0;
  small.forEach((cntA, tok) => {
    const cntB = large.get(tok);
    if (cntB) {
      sharedChars += Math.min(cntA, cntB) * tok.length;
    }
  });
  return (2 * sharedChars) / total;
}

function buildUnchangedFileRecord(filePath, text) {
  const lines = DiffEngine.splitLines(text);
  const ops = new Array(lines.length);
  const splitRows = new Array(lines.length);
  for (let i = 0; i < lines.length; i++) {
    const op = { type: 'equal', oldLine: i + 1, newLine: i + 1, text: lines[i] };
    ops[i] = op;
    splitRows[i] = { left: op, right: op };
  }
  return {
    path: filePath,
    isMarkdown: isMarkdownFile(filePath),
    status: 'unchanged',
    oldText: text,
    newText: text,
    additions: 0,
    deletions: 0,
    ops,
    hunks: ops.length > 0 ? [{ type: 'collapsed', id: 'hunk_0', count: ops.length, ops: ops.slice() }] : [],
    splitRows,
    splitHunks: splitRows.length > 0 ? [{ type: 'collapsed', id: 'shunk_0', count: splitRows.length, rows: splitRows.slice() }] : []
  };
}

function buildFileRecord(filePath, status, oldText, newText, ignoreWhitespace, contextLines, extra) {
  const perfOn = PerfLogger.isEnabled();
  const t0 = perfOn ? PerfLogger.now() : 0;
  const ops = DiffEngine.diffLines(oldText, newText, { ignoreWhitespace });
  const t1 = perfOn ? PerfLogger.now() : 0;
  const annotatedOps = DiffEngine.annotateWordDiffs(ops);
  let additions = 0;
  let deletions = 0;
  for (let j = 0; j < annotatedOps.length; j++) {
    if (annotatedOps[j].type === 'insert') additions++;
    else if (annotatedOps[j].type === 'delete') deletions++;
  }
  const splitRows = DiffEngine.buildSplitRows(annotatedOps);
  const rec = {
    path: filePath,
    isMarkdown: isMarkdownFile(filePath),
    status,
    oldText,
    newText,
    additions,
    deletions,
    ops: annotatedOps,
    hunks: DiffEngine.buildHunks(annotatedOps, contextLines),
    splitRows,
    splitHunks: DiffEngine.buildSplitHunks(splitRows, contextLines)
  };
  if (perfOn) {
    PerfLogger.addAccum('comparison.diffLines', t1 - t0);
    PerfLogger.addAccum('comparison.annotateAndSplit', PerfLogger.now() - t1);
  }
  if (extra) Object.assign(rec, extra);
  return rec;
}

function computeComparison(beforeMap, afterMap, options) {
  const perfOn = PerfLogger.isEnabled();
  const perfTimer = perfOn ? PerfLogger.start('comparison.total') : null;
  if (perfOn) {
    PerfLogger.resetAccum('comparison.');
    PerfLogger.resetAccum('diffEngine.');
  }
  const opts = options || {};
  const includeNonMd = Boolean(opts.includeNonMd);
  const ignoreWhitespace = Boolean(opts.ignoreWhitespace);
  const baselineOnly = Boolean(opts.baselineOnly);
  const detectRenames = opts.detectRenames !== false;
  const contextLines = typeof opts.contextLines === 'number' ? opts.contextLines : 3;

  const allPathsSet = Object.create(null);
  if (!baselineOnly) {
    Object.keys(beforeMap || {}).forEach((p) => { allPathsSet[p] = true; });
  }
  Object.keys(afterMap || {}).forEach((p) => { allPathsSet[p] = true; });

  const paths = Object.keys(allPathsSet)
    .filter((p) => (includeNonMd ? isSupportedTextFile(p) : isMarkdownFile(p)))
    .sort((a, b) => a.localeCompare(b, 'es'));

  const files = [];
  const deletedCandidates = [];
  const addedCandidates = [];
  const stats = {
    totalFiles: 0,
    changedFiles: 0,
    modifiedFiles: 0,
    renamedFiles: 0,
    addedFiles: 0,
    deletedFiles: 0,
    unchangedFiles: 0,
    baselineFiles: 0,
    totalAdditions: 0,
    totalDeletions: 0,
    baselineOnly
  };

  for (let i = 0; i < paths.length; i++) {
    const filePath = paths[i];
    if (baselineOnly) {
      const newText = (afterMap && afterMap[filePath]) || '';
      const lines = DiffEngine.splitLines(newText);
      const ops = lines.map((text, idx) => ({
        type: 'equal',
        oldLine: null,
        newLine: idx + 1,
        text
      }));
      const splitRows = ops.map((op) => ({ left: null, right: op }));
      stats.totalFiles++;
      stats.baselineFiles++;
      stats.unchangedFiles++;
      files.push({
        path: filePath,
        isMarkdown: isMarkdownFile(filePath),
        status: 'baseline',
        oldText: '',
        newText,
        additions: 0,
        deletions: 0,
        ops,
        hunks: ops.map((op) => ({ type: 'op', op })),
        splitRows,
        splitHunks: splitRows.map((row) => ({ type: 'row', row }))
      });
      continue;
    }

    const inBefore = Object.prototype.hasOwnProperty.call(beforeMap || {}, filePath);
    const inAfter = Object.prototype.hasOwnProperty.call(afterMap || {}, filePath);
    if (!inBefore && inAfter) {
      addedCandidates.push(filePath);
      continue;
    }
    if (inBefore && !inAfter) {
      deletedCandidates.push(filePath);
      continue;
    }

    const oldRaw = beforeMap[filePath];
    const newRaw = afterMap[filePath];
    if (!ignoreWhitespace && oldRaw === newRaw) {
      stats.unchangedFiles++;
      stats.totalFiles++;
      files.push(buildUnchangedFileRecord(filePath, newRaw));
      continue;
    }

    const rec = buildFileRecord(filePath, 'unchanged', oldRaw, newRaw, ignoreWhitespace, contextLines);
    if (rec.additions > 0 || rec.deletions > 0) {
      rec.status = 'modified';
      stats.modifiedFiles++;
      stats.changedFiles++;
    } else {
      stats.unchangedFiles++;
    }
    stats.totalFiles++;
    stats.totalAdditions += rec.additions;
    stats.totalDeletions += rec.deletions;
    files.push(rec);
  }

  if (!baselineOnly) {
    const usedDel = new Set();
    const usedAdd = new Set();
    const renT0 = perfOn ? PerfLogger.now() : 0;
    let renamePairsChecked = 0;
    let renameWordDiffCalls = 0;
    if (detectRenames && deletedCandidates.length > 0 && addedCandidates.length > 0) {
      const delProfiles = deletedCandidates.map((p) => buildRenameProfile(beforeMap[p]));
      const addProfiles = addedCandidates.map((p) => buildRenameProfile(afterMap[p]));
      const delIsMd = deletedCandidates.map((p) => isMarkdownFile(p));
      const addIsMd = addedCandidates.map((p) => isMarkdownFile(p));
      const pairScores = [];
      for (let di = 0; di < deletedCandidates.length; di++) {
        const dPath = deletedCandidates[di];
        const pA = delProfiles[di];
        for (let ai = 0; ai < addedCandidates.length; ai++) {
          if (delIsMd[di] !== addIsMd[ai]) continue;
          const aPath = addedCandidates[ai];
          const pB = addProfiles[ai];
          renamePairsChecked++;
          let sim = 0;
          if (!pA.trimmed && !pB.trimmed) {
            sim = 1;
          } else if (!pA.trimmed || !pB.trimmed) {
            sim = 0;
          } else if (pA.trimmed === pB.trimmed || pA.sample === pB.sample) {
            sim = 1;
          } else {
            const minLen = Math.min(pA.sample.length, pB.sample.length);
            const maxLen = Math.max(pA.sample.length, pB.sample.length);
            if (maxLen > 0 && minLen / maxLen >= 0.35 && tokenDiceUpperBound(pA, pB) >= 0.59) {
              renameWordDiffCalls++;
              sim = DiffEngine.wordDiff(pA.sample, pB.sample).similarity;
            }
          }
          if (sim >= 0.60) {
            pairScores.push({ dPath, aPath, sim });
          }
        }
      }
      if (perfOn) {
        PerfLogger.record('comparison.renameDetect', PerfLogger.now() - renT0, {
          deleted: deletedCandidates.length,
          added: addedCandidates.length,
          pairsChecked: renamePairsChecked,
          wordDiffCalls: renameWordDiffCalls,
          candidates: pairScores.length
        });
      }
      pairScores.sort((x, y) => y.sim - x.sim);
      for (let pi = 0; pi < pairScores.length; pi++) {
        const cand = pairScores[pi];
        if (usedDel.has(cand.dPath) || usedAdd.has(cand.aPath)) continue;
        usedDel.add(cand.dPath);
        usedAdd.add(cand.aPath);
        const renRec = buildFileRecord(
          cand.aPath,
          'renamed',
          beforeMap[cand.dPath],
          afterMap[cand.aPath],
          ignoreWhitespace,
          contextLines,
          { oldPath: cand.dPath, similarity: cand.sim }
        );
        stats.renamedFiles++;
        stats.changedFiles++;
        stats.totalFiles++;
        stats.totalAdditions += renRec.additions;
        stats.totalDeletions += renRec.deletions;
        files.push(renRec);
      }
    }

    for (let d2 = 0; d2 < deletedCandidates.length; d2++) {
      const dp = deletedCandidates[d2];
      if (usedDel.has(dp)) continue;
      const delRec = buildFileRecord(dp, 'deleted', beforeMap[dp], '', ignoreWhitespace, contextLines);
      stats.deletedFiles++;
      stats.changedFiles++;
      stats.totalFiles++;
      stats.totalDeletions += delRec.deletions;
      files.push(delRec);
    }

    for (let a2 = 0; a2 < addedCandidates.length; a2++) {
      const ap = addedCandidates[a2];
      if (usedAdd.has(ap)) continue;
      const addRec = buildFileRecord(ap, 'added', '', afterMap[ap], ignoreWhitespace, contextLines);
      stats.addedFiles++;
      stats.changedFiles++;
      stats.totalFiles++;
      stats.totalAdditions += addRec.additions;
      files.push(addRec);
    }

    files.sort((a, b) => a.path.localeCompare(b.path, 'es'));
  }

  if (perfOn) {
    PerfLogger.flushAccum('comparison.');
    PerfLogger.flushAccum('diffEngine.');
  }
  if (perfTimer) {
    perfTimer.end({
      totalFiles: stats.totalFiles,
      changed: stats.changedFiles,
      unchanged: stats.unchangedFiles,
      renamed: stats.renamedFiles,
      baselineOnly,
      ignoreWhitespace
    });
  }
  return { files, stats };
}

function buildProjectFromSingleFile(fileObj) {
  const rawName = normalizePath((fileObj && fileObj.name) || 'documento.md');
  const text = String((fileObj && fileObj.text) || '');
  const now = new Date().toISOString();
  const project = {
    id: slugifyProjectName(rawName.replace(/\.[^.]+$/, '')),
    name: rawName,
    description: 'Revisión rápida de borrador inicial (1 archivo suelto).',
    meta: {
      schemaVersion: '2.0',
      name: rawName,
      description: 'Revisión rápida de borrador inicial.',
      createdAt: now
    },
    dirSegments: [],
    sharedAssets: Object.create(null),
    iterations: [
      {
        id: 'iteracion_1',
        number: 1,
        meta: {
          schemaVersion: '2.0',
          id: 'iteracion_1',
          number: 1,
          title: `Borrador · ${rawName}`,
          status: 'draft',
          description: 'Archivo cargado en modo rápido sin carpeta base.',
          createdAt: now,
          updatedAt: now,
          updatedBy: ''
        },
        textMap: { [rawName]: text },
        assets: Object.create(null),
        feedbackJsonEntries: []
      }
    ]
  };
  return {
    ok: true,
    mode: 'single-project',
    virtual: true,
    workspaceName: project.name,
    projects: [project]
  };
}

function buildProjectFromTwoFiles(fileA, fileB) {
  const aName = normalizePath((fileA && fileA.name) || 'antes.md');
  const bName = normalizePath((fileB && fileB.name) || 'despues.md');
  const canonicalPath = bName || aName;
  const label = aName === bName ? canonicalPath : `${aName} → ${bName}`;
  const now = new Date().toISOString();
  const project = {
    id: slugifyProjectName(canonicalPath.replace(/\.[^.]+$/, '')),
    name: label,
    description: 'Comparación rápida entre dos archivos sueltos.',
    meta: {
      schemaVersion: '2.0',
      name: label,
      description: 'Comparación rápida entre dos archivos sueltos.',
      createdAt: now
    },
    dirSegments: [],
    sharedAssets: Object.create(null),
    iterations: [
      {
        id: 'iteracion_1',
        number: 1,
        meta: {
          schemaVersion: '2.0',
          id: 'iteracion_1',
          number: 1,
          title: `Base · ${aName}`,
          status: 'archived',
          description: 'Primer archivo seleccionado.',
          createdAt: now,
          updatedAt: now,
          updatedBy: ''
        },
        textMap: { [canonicalPath]: String((fileA && fileA.text) || '') },
        assets: Object.create(null),
        feedbackJsonEntries: []
      },
      {
        id: 'iteracion_2',
        number: 2,
        meta: {
          schemaVersion: '2.0',
          id: 'iteracion_2',
          number: 2,
          title: `Actual · ${bName}`,
          status: 'in_review',
          description: 'Segundo archivo seleccionado.',
          createdAt: now,
          updatedAt: now,
          updatedBy: ''
        },
        textMap: { [canonicalPath]: String((fileB && fileB.text) || '') },
        assets: Object.create(null),
        feedbackJsonEntries: []
      }
    ]
  };
  return {
    ok: true,
    mode: 'single-project',
    virtual: true,
    workspaceName: project.name,
    projects: [project]
  };
}

function searchContent(files, query, options) {
  const perfTimer = PerfLogger.start('search.content', { files: (files || []).length, queryLen: (query || '').length });
  const opts = options || {};
  const changedOnly = Boolean(opts.changedOnly);
  const qNorm = stripAccents(query || '');
  if (!qNorm) {
    if (perfTimer) perfTimer.end({ matches: 0 });
    return { query: query || '', totalFilesMatched: 0, totalMatches: 0, totalChangedMatches: 0, groups: [] };
  }

  const groups = [];
  let totalMatches = 0;
  let totalChangedMatches = 0;
  const list = files || [];

  for (let i = 0; i < list.length; i++) {
    const f = list[i];
    const ops = f.ops || [];
    const matches = [];
    let fChangedMatches = 0;
    for (let j = 0; j < ops.length; j++) {
      const op = ops[j];
      if (changedOnly && op.type === 'equal') continue;
      if (stripAccents(op.text).indexOf(qNorm) !== -1) {
        if (op.type !== 'equal') fChangedMatches++;
        matches.push({
          type: op.type,
          oldLine: op.oldLine,
          newLine: op.newLine,
          text: op.text
        });
      }
    }
    if (matches.length > 0) {
      totalMatches += matches.length;
      totalChangedMatches += fChangedMatches;
      groups.push({
        path: f.path,
        status: f.status,
        totalMatches: matches.length,
        changedMatches: fChangedMatches,
        matches
      });
    }
  }

  if (perfTimer) {
    perfTimer.end({ filesMatched: groups.length, matches: totalMatches, changedOnly });
  }
  return {
    query: query || '',
    totalFilesMatched: groups.length,
    totalMatches,
    totalChangedMatches,
    groups
  };
}

// Browser File System Access API helpers
async function resolveSubdirHandle(rootDirHandle, segments, create) {
  if (!rootDirHandle || typeof rootDirHandle.getDirectoryHandle !== 'function') return null;
  let current = rootDirHandle;
  const list = segments || [];
  for (let i = 0; i < list.length; i++) {
    const seg = list[i];
    if (!seg) continue;
    current = await current.getDirectoryHandle(seg, { create: Boolean(create) });
  }
  return current;
}

async function collectDirectoryHandles(dirHandle, prefix, outFiles, stats) {
  stats.dirs++;
  const base = prefix ? `${prefix}/` : '';
  const subdirs = [];
  for await (const pair of dirHandle.entries()) {
    const name = pair[0];
    const handle = pair[1];
    const rel = base + name;
    if (isIgnoredPath(rel)) continue;
    if (handle.kind === 'directory') {
      subdirs.push({ handle, rel });
    } else if (handle.kind === 'file') {
      if (isImageFile(rel)) {
        outFiles.push({ rel, kind: 'image', handle });
      } else if (isSupportedTextFile(rel) || /\.json$/i.test(rel)) {
        outFiles.push({ rel, kind: 'text', handle });
      }
    }
  }
  await runWithConcurrency(subdirs, IO_CONCURRENCY, (sd) =>
    collectDirectoryHandles(sd.handle, sd.rel, outFiles, stats)
  );
}

async function readFromDirectoryHandle(dirHandle, prefix, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const lazyAssets = Boolean(opts.lazyAssets);
  const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
  const perfTimer = PerfLogger.start('io.readFromDirectoryHandle', { lazyAssets });
  const stats = { files: 0, images: 0, lazyImages: 0, bytes: 0, dirs: 0 };

  const tasks = [];
  await collectDirectoryHandles(dirHandle, prefix || '', tasks, stats);

  const entries = [];
  const eagerTasks = [];
  for (let i = 0; i < tasks.length; i++) {
    const t = tasks[i];
    if (t.kind === 'image' && lazyAssets) {
      entries.push({ relativePath: t.rel, isAsset: true, assetHandle: t.handle });
      stats.lazyImages++;
    } else {
      eagerTasks.push(t);
    }
  }

  let loaded = 0;
  const total = eagerTasks.length;
  if (onProgress) onProgress({ loaded: 0, total, imagesDeferred: stats.lazyImages });

  const readResults = await runWithConcurrency(eagerTasks, IO_CONCURRENCY, async (t) => {
    try {
      const file = await t.handle.getFile();
      if (file.size > MAX_FILE_BYTES) return null;
      if (t.kind === 'image') {
        const dataUrl = await readFileAsDataUrl(file, t.rel);
        if (!dataUrl) return null;
        stats.images++;
        stats.bytes += file.size;
        return { relativePath: t.rel, isAsset: true, dataUrl };
      }
      const text = await file.text();
      stats.files++;
      stats.bytes += file.size;
      return { relativePath: t.rel, text };
    } catch {
      return null;
    } finally {
      loaded++;
      if (onProgress && (loaded === total || loaded % 10 === 0)) {
        onProgress({ loaded, total, imagesDeferred: stats.lazyImages });
      }
    }
  });

  for (let j = 0; j < readResults.length; j++) {
    if (readResults[j]) entries.push(readResults[j]);
  }

  if (perfTimer) {
    perfTimer.end({
      files: stats.files,
      images: stats.images,
      lazyImages: stats.lazyImages,
      dirs: stats.dirs,
      totalMB: Math.round((stats.bytes / (1024 * 1024)) * 100) / 100
    });
  }
  return entries;
}

function readAllDirectoryEntries(reader) {
  return new Promise((resolve, reject) => {
    const all = [];
    function nextBatch() {
      reader.readEntries((batch) => {
        if (!batch || batch.length === 0) resolve(all);
        else {
          for (let i = 0; i < batch.length; i++) all.push(batch[i]);
          nextBatch();
        }
      }, reject);
    }
    nextBatch();
  });
}

async function collectWebkitEntries(entry, prefix, outFiles, stats) {
  const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
  if (isIgnoredPath(rel)) return;
  if (entry.isFile) {
    if (isImageFile(rel)) outFiles.push({ rel, kind: 'image', entry });
    else if (isSupportedTextFile(rel) || /\.json$/i.test(rel)) outFiles.push({ rel, kind: 'text', entry });
    return;
  }
  if (entry.isDirectory) {
    stats.dirs++;
    const reader = entry.createReader();
    const children = await readAllDirectoryEntries(reader);
    await runWithConcurrency(children, IO_CONCURRENCY, (child) =>
      collectWebkitEntries(child, rel, outFiles, stats)
    );
  }
}

async function readFromWebkitEntry(entry, prefix, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const lazyAssets = Boolean(opts.lazyAssets);
  const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
  const perfTimer = PerfLogger.start('io.readFromWebkitEntry', { lazyAssets });
  const stats = { files: 0, images: 0, lazyImages: 0, bytes: 0, dirs: 0 };

  const tasks = [];
  await collectWebkitEntries(entry, prefix || '', tasks, stats);

  const entries = [];
  const eagerTasks = [];
  for (let i = 0; i < tasks.length; i++) {
    const t = tasks[i];
    if (t.kind === 'image' && lazyAssets) {
      entries.push({ relativePath: t.rel, isAsset: true, assetEntry: t.entry });
      stats.lazyImages++;
    } else {
      eagerTasks.push(t);
    }
  }

  let loaded = 0;
  const total = eagerTasks.length;
  if (onProgress) onProgress({ loaded: 0, total, imagesDeferred: stats.lazyImages });

  const readResults = await runWithConcurrency(eagerTasks, IO_CONCURRENCY, async (t) => {
    try {
      const file = await getFileFromEntry(t.entry);
      if (!file || file.size > MAX_FILE_BYTES) return null;
      if (t.kind === 'image') {
        const dataUrl = await readFileAsDataUrl(file, t.rel);
        if (!dataUrl) return null;
        stats.images++;
        stats.bytes += file.size;
        return { relativePath: t.rel, isAsset: true, dataUrl };
      }
      const text = await file.text();
      stats.files++;
      stats.bytes += file.size;
      return { relativePath: t.rel, text };
    } catch {
      return null;
    } finally {
      loaded++;
      if (onProgress && (loaded === total || loaded % 10 === 0)) {
        onProgress({ loaded, total, imagesDeferred: stats.lazyImages });
      }
    }
  });

  for (let j = 0; j < readResults.length; j++) {
    if (readResults[j]) entries.push(readResults[j]);
  }

  if (perfTimer) {
    perfTimer.end({
      files: stats.files,
      images: stats.images,
      lazyImages: stats.lazyImages,
      dirs: stats.dirs,
      totalMB: Math.round((stats.bytes / (1024 * 1024)) * 100) / 100
    });
  }
  return entries;
}

async function readFromFileList(fileList, stripFirstFolder, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const lazyAssets = Boolean(opts.lazyAssets);
  const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
  const perfTimer = PerfLogger.start('io.readFromFileList', { listLength: fileList ? fileList.length : 0, lazyAssets });
  let files = 0;
  let images = 0;
  let lazyImages = 0;
  let bytes = 0;
  const entries = [];
  const eagerTasks = [];

  for (let i = 0; i < fileList.length; i++) {
    const f = fileList[i];
    let rel = normalizePath(f.webkitRelativePath || f.name);
    if (stripFirstFolder && rel.indexOf('/') !== -1) {
      rel = rel.slice(rel.indexOf('/') + 1);
    }
    if (!rel || isIgnoredPath(rel)) continue;
    const isImg = isImageFile(rel);
    if (!isImg && !isSupportedTextFile(rel) && !/\.json$/i.test(rel)) continue;
    if (f.size > MAX_FILE_BYTES) continue;
    if (isImg && lazyAssets) {
      entries.push({ relativePath: rel, isAsset: true, assetFile: f });
      lazyImages++;
    } else {
      eagerTasks.push({ rel, isImg, file: f });
    }
  }

  let loaded = 0;
  const total = eagerTasks.length;
  if (onProgress) onProgress({ loaded: 0, total, imagesDeferred: lazyImages });

  const readResults = await runWithConcurrency(eagerTasks, IO_CONCURRENCY, async (t) => {
    try {
      if (t.isImg) {
        const imgUrl = await readFileAsDataUrl(t.file, t.rel);
        if (!imgUrl) return null;
        images++;
        bytes += t.file.size;
        return { relativePath: t.rel, isAsset: true, dataUrl: imgUrl };
      }
      const text = await t.file.text();
      files++;
      bytes += t.file.size;
      return { relativePath: t.rel, text };
    } catch {
      return null;
    } finally {
      loaded++;
      if (onProgress && (loaded === total || loaded % 10 === 0)) {
        onProgress({ loaded, total, imagesDeferred: lazyImages });
      }
    }
  });

  for (let j = 0; j < readResults.length; j++) {
    if (readResults[j]) entries.push(readResults[j]);
  }

  if (perfTimer) {
    perfTimer.end({
      files,
      images,
      lazyImages,
      totalMB: Math.round((bytes / (1024 * 1024)) * 100) / 100
    });
  }
  return entries;
}

async function readFeedbackFromIterationHandle(rootDirHandle, projectDirSegments, iterationFolderName) {
  if (!rootDirHandle || typeof rootDirHandle.entries !== 'function' || !iterationFolderName) return [];
  const iterHandle = await resolveSubdirHandle(rootDirHandle, (projectDirSegments || []).concat([iterationFolderName]), false);
  if (!iterHandle) return [];
  const jsonEntries = [];
  for await (const pair of iterHandle.entries()) {
    const name = pair[0];
    const handle = pair[1];
    if (handle && handle.kind === 'directory' && FEEDBACK_ALIASES.indexOf(stripAccents(name)) !== -1) {
      const sub = await readFromDirectoryHandle(handle, '');
      for (let i = 0; i < sub.length; i++) {
        if (/\.json$/i.test(sub[i].relativePath)) {
          jsonEntries.push({ filename: sub[i].relativePath, rawText: sub[i].text });
        }
      }
    }
  }
  return jsonEntries.sort((a, b) => a.filename.localeCompare(b.filename, 'es'));
}

async function writeFeedbackToIterationHandle(rootDirHandle, projectDirSegments, iterationFolderName, filename, jsonText) {
  const iterHandle = await resolveSubdirHandle(rootDirHandle, (projectDirSegments || []).concat([iterationFolderName]), false);
  if (!iterHandle) throw new Error('No se encontró la carpeta de la iteración.');
  const fbDir = await iterHandle.getDirectoryHandle('feedback', { create: true });
  const fileHandle = await fbDir.getFileHandle(filename, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(jsonText);
  await writable.close();
}

async function writeIterationMetaToHandle(rootDirHandle, projectDirSegments, iterationFolderName, jsonText) {
  const iterHandle = await resolveSubdirHandle(rootDirHandle, (projectDirSegments || []).concat([iterationFolderName]), false);
  if (!iterHandle) throw new Error('No se encontró la carpeta de la iteración.');
  const fileHandle = await iterHandle.getFileHandle('iteration.json', { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(jsonText);
  await writable.close();
}

function slugifyProjectName(name) {
  const clean = stripAccents(name || '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return clean || 'nuevo-proyecto';
}

function isValidProjectSlug(slug) {
  return /^[a-z0-9][a-z0-9_-]{0,48}$/.test(String(slug || ''));
}

function serializeProjectMeta(meta, updatedBy) {
  const now = new Date().toISOString();
  const obj = meta && typeof meta === 'object' ? meta : {};
  return {
    schemaVersion: '2.0',
    name: String(obj.name || '').trim() || 'Proyecto',
    description: typeof obj.description === 'string' ? obj.description.trim() : '',
    createdAt: typeof obj.createdAt === 'string' && obj.createdAt ? obj.createdAt : now,
    updatedAt: now,
    updatedBy: String(updatedBy || obj.updatedBy || 'Anónimo').trim() || 'Anónimo'
  };
}

async function writeProjectMetaToHandle(rootDirHandle, projectDirSegments, jsonText) {
  const projHandle = await resolveSubdirHandle(rootDirHandle, projectDirSegments || [], false);
  if (!projHandle) throw new Error('No se encontró la carpeta del proyecto.');
  const fileHandle = await projHandle.getFileHandle('project.json', { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(jsonText);
  await writable.close();
}

async function createProjectInHandle(rootDirHandle, wrapperSegments, { slug, name, description, author }) {
  const cleanSlug = String(slug || '').trim().toLowerCase();
  if (!isValidProjectSlug(cleanSlug)) {
    throw new Error('Identificador de carpeta inválido (usa solo letras minúsculas, números, guiones o guiones bajos).');
  }
  const parentHandle = await resolveSubdirHandle(rootDirHandle, wrapperSegments || [], true);
  if (!parentHandle) throw new Error('No se pudo acceder a la carpeta contenedora de proyectos.');

  const projHandle = await parentHandle.getDirectoryHandle(cleanSlug, { create: true });
  const projMeta = serializeProjectMeta({ name: name || prettifySlug(cleanSlug), description: description || '' }, author);
  const projMetaFile = await projHandle.getFileHandle('project.json', { create: true });
  const pmW = await projMetaFile.createWritable();
  await pmW.write(JSON.stringify(projMeta, null, 2) + '\n');
  await pmW.close();

  const iter1Handle = await projHandle.getDirectoryHandle('iteracion_1', { create: true });
  await iter1Handle.getDirectoryHandle('feedback', { create: true });

  const now = new Date().toISOString();
  const iter1Meta = {
    schemaVersion: '2.0',
    id: 'iteracion_1',
    number: 1,
    title: 'Iteración 1 · Borrador inicial',
    status: 'draft',
    description: 'Iteración inicial creada desde Comparador Portable.',
    createdAt: now,
    updatedAt: now,
    updatedBy: String(author || 'Anónimo').trim() || 'Anónimo'
  };
  const imFile = await iter1Handle.getFileHandle('iteration.json', { create: true });
  const imW = await imFile.createWritable();
  await imW.write(JSON.stringify(iter1Meta, null, 2) + '\n');
  await imW.close();

  const initialDocName = 'documento-inicial.md';
  const initialDocContent = `# ${projMeta.name}\n\n${projMeta.description ? `${projMeta.description}\n\n` : ''}> [!NOTE]\n> Añade tus documentos Markdown en \`iteracion_1/\` y crea \`iteracion_2/\` cuando comiences la siguiente revisión.\n`;
  const docFile = await iter1Handle.getFileHandle(initialDocName, { create: true });
  const dfW = await docFile.createWritable();
  await dfW.write(initialDocContent);
  await dfW.close();

  return {
    id: cleanSlug,
    name: projMeta.name,
    description: projMeta.description,
    meta: projMeta,
    dirSegments: (wrapperSegments || []).concat([cleanSlug]),
    sharedAssets: Object.create(null),
    iterations: [
      {
        id: 'iteracion_1',
        number: 1,
        meta: iter1Meta,
        textMap: { [initialDocName]: initialDocContent },
        assets: Object.create(null),
        feedbackJsonEntries: []
      }
    ]
  };
}

async function scanProjectUpdatesFromHandle(rootDirHandle, project) {
  const perfTimer = PerfLogger.start('autoRefresh.scanProjectUpdates');
  const updatedMetas = [];
  const newIterations = [];
  if (!rootDirHandle || !project || typeof rootDirHandle.getDirectoryHandle !== 'function') {
    if (perfTimer) perfTimer.end({ skipped: true });
    return { updatedMetas, newIterations };
  }

  const projHandle = await resolveSubdirHandle(rootDirHandle, project.dirSegments || [], false);
  if (!projHandle || typeof projHandle.entries !== 'function') {
    if (perfTimer) perfTimer.end({ skipped: true });
    return { updatedMetas, newIterations };
  }

  const existingById = Object.create(null);
  (project.iterations || []).forEach((it) => { existingById[it.id] = it; });

  for await (const pair of projHandle.entries()) {
    const name = pair[0];
    const handle = pair[1];
    if (!handle || handle.kind !== 'directory') continue;
    const iterInfo = IterationModel.parseIterationFolderName(name);
    if (!iterInfo) continue;

    if (existingById[name]) {
      const cur = existingById[name];
      try {
        const metaHandle = await handle.getFileHandle('iteration.json', { create: false });
        const metaFile = await metaHandle.getFile();
        const metaRaw = await metaFile.text();
        const nextMeta = IterationModel.normalizeIterationMeta(metaRaw, name, iterInfo.number);
        const changed = (
          nextMeta.status !== cur.meta.status ||
          nextMeta.title !== cur.meta.title ||
          nextMeta.description !== cur.meta.description ||
          nextMeta.updatedAt !== cur.meta.updatedAt
        );
        if (changed) {
          updatedMetas.push({ id: name, prevMeta: cur.meta, nextMeta });
        }
      } catch {}
    } else {
      try {
        const rawEntries = await readFromDirectoryHandle(handle, '', { lazyAssets: true });
        let metaRaw = null;
        const textMap = Object.create(null);
        const assets = Object.create(null);
        const assetLoaders = Object.create(null);
        const feedbackJsonEntries = [];

        for (let i = 0; i < rawEntries.length; i++) {
          const item = rawEntries[i];
          const rel = normalizePath(item.relativePath);
          if (rel.toLowerCase() === 'iteration.json' && !isBinaryContent(item.text)) {
            metaRaw = item.text;
            continue;
          }
          const subSlash = rel.indexOf('/');
          if (subSlash !== -1) {
            const subTop = rel.slice(0, subSlash);
            const subRest = rel.slice(subSlash + 1);
            if (FEEDBACK_ALIASES.indexOf(stripAccents(subTop)) !== -1) {
              if (/\.json$/i.test(subRest) && !isBinaryContent(item.text)) {
                feedbackJsonEntries.push({ filename: subRest, rawText: item.text });
              }
              continue;
            }
          }
          if (item.isAsset) {
            if (item.dataUrl) assets[rel] = item.dataUrl;
            else attachLazyAsset(assetLoaders, rel, item);
          } else if (!isBinaryContent(item.text) && isSupportedTextFile(rel)) {
            textMap[rel] = item.text;
          }
        }

        const meta = IterationModel.normalizeIterationMeta(metaRaw, name, iterInfo.number);
        newIterations.push({
          id: name,
          number: meta.number,
          meta,
          textMap,
          assets,
          assetLoaders,
          feedbackJsonEntries: feedbackJsonEntries.sort((a, b) => a.filename.localeCompare(b.filename, 'es'))
        });
      } catch {}
    }
  }

  if (perfTimer) {
    perfTimer.end({ updatedMetas: updatedMetas.length, newIterations: newIterations.length });
  }
  return {
    updatedMetas,
    newIterations: IterationModel.sortIterations(newIterations)
  };
}

function computeFileEvolution(project, filePath) {
  if (!project || !filePath || !Array.isArray(project.iterations)) return [];
  const perfTimer = PerfLogger.start('file.evolution', { iterations: project.iterations.length });
  const iterations = project.iterations;
  const out = [];

  for (let i = 0; i < iterations.length; i++) {
    const it = iterations[i];
    const inCur = Object.prototype.hasOwnProperty.call(it.textMap || {}, filePath);
    const curText = inCur ? it.textMap[filePath] : '';
    const prevIt = i > 0 ? iterations[i - 1] : null;
    const inPrev = prevIt ? Object.prototype.hasOwnProperty.call(prevIt.textMap || {}, filePath) : false;
    const prevText = inPrev ? prevIt.textMap[filePath] : '';

    if (i === 0) {
      out.push({
        iterationId: it.id,
        number: it.number,
        title: (it.meta && it.meta.title) || it.id,
        status: inCur ? 'baseline' : 'absent',
        present: inCur,
        additions: 0,
        deletions: 0
      });
      continue;
    }

    if (!inPrev && !inCur) {
      out.push({
        iterationId: it.id,
        number: it.number,
        title: (it.meta && it.meta.title) || it.id,
        status: 'absent',
        present: false,
        additions: 0,
        deletions: 0
      });
    } else if (!inPrev && inCur) {
      const addedLines = DiffEngine.splitLines(curText).length;
      out.push({
        iterationId: it.id,
        number: it.number,
        title: (it.meta && it.meta.title) || it.id,
        status: 'added',
        present: true,
        additions: addedLines,
        deletions: 0
      });
    } else if (inPrev && !inCur) {
      const delLines = DiffEngine.splitLines(prevText).length;
      out.push({
        iterationId: it.id,
        number: it.number,
        title: (it.meta && it.meta.title) || it.id,
        status: 'deleted',
        present: false,
        additions: 0,
        deletions: delLines
      });
    } else if (curText === prevText) {
      out.push({
        iterationId: it.id,
        number: it.number,
        title: (it.meta && it.meta.title) || it.id,
        status: 'unchanged',
        present: true,
        additions: 0,
        deletions: 0
      });
    } else {
      const ops = DiffEngine.diffLines(prevText, curText);
      let additions = 0;
      let deletions = 0;
      for (let j = 0; j < ops.length; j++) {
        if (ops[j].type === 'insert') additions++;
        else if (ops[j].type === 'delete') deletions++;
      }
      out.push({
        iterationId: it.id,
        number: it.number,
        title: (it.meta && it.meta.title) || it.id,
        status: additions > 0 || deletions > 0 ? 'modified' : 'unchanged',
        present: true,
        additions,
        deletions
      });
    }
  }

  if (perfTimer) perfTimer.end({ path: filePath });
  return out;
}

export const ProjectLoader = {
  normalizePath,
  stripAccents,
  isIgnoredPath,
  isBinaryContent,
  isMarkdownFile,
  isImageFile,
  isSupportedTextFile,
  slugifyProjectName,
  isValidProjectSlug,
  serializeProjectMeta,
  classifyWorkspaceEntries,
  buildProjectFromSingleFile,
  buildProjectFromTwoFiles,
  computeComparison,
  computeFileEvolution,
  searchContent,
  resolveSubdirHandle,
  readFromDirectoryHandle,
  readFromWebkitEntry,
  readFromFileList,
  loadAssetsForDocument,
  hydrateProjectAssetsForSnapshot,
  extractReferencedAssetPaths,
  readFeedbackFromIterationHandle,
  writeFeedbackToIterationHandle,
  writeIterationMetaToHandle,
  writeProjectMetaToHandle,
  createProjectInHandle,
  scanProjectUpdatesFromHandle
};
