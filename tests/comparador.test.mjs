import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DiffEngine } from '../src/core/diffEngine.js';
import { MarkdownVisualDiff } from '../src/core/markdownVisualDiff.js';
import { IterationModel } from '../src/core/iterationModel.js';
import { ProjectLoader } from '../src/core/projectLoader.js';
import { ProjectSummary } from '../src/core/projectSummary.js';
import { FeedbackManager } from '../src/core/feedbackManager.js';
import { CommentRelocator } from '../src/core/commentRelocator.js';
import { SnapshotExporter } from '../src/core/snapshotExporter.js';
import { AutoRefreshController } from '../src/core/autoRefreshController.js';
import { SHORTCUTS_LIST } from '../src/hooks/useKeyboardShortcuts.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const HTML_PATH = path.join(PROJECT_ROOT, 'comparador.html');
const PROYECTOS_DIR = path.join(PROJECT_ROOT, 'proyectos');

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem(k) { return store.has(k) ? store.get(k) : null; },
    setItem(k, v) { store.set(k, String(v)); },
    removeItem(k) { store.delete(k); },
    clear() { store.clear(); }
  };
}

function walkDisk(dir, prefix) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      out.push(...walkDisk(full, rel));
    } else if (entry.isFile()) {
      if (ProjectLoader.isImageFile(rel)) {
        out.push({ relativePath: rel, isAsset: true, dataUrl: 'data:image/png;base64,' + fs.readFileSync(full).toString('base64') });
      } else {
        out.push({ relativePath: rel, text: fs.readFileSync(full, 'utf8') });
      }
    }
  }
  return out;
}

test('DiffEngine: archivos idénticos, vacíos, CRLF vs LF e ignorar espacios', () => {
  assert.deepEqual(DiffEngine.diffLines('', ''), []);

  const eq = DiffEngine.diffLines('uno\ndos\n', 'uno\ndos\n');
  assert.equal(eq.length, 2);
  assert.ok(eq.every((o) => o.type === 'equal'));

  const added = DiffEngine.diffLines('', 'hola\nmundo\n');
  assert.equal(added.filter((o) => o.type === 'insert').length, 2);

  const deleted = DiffEngine.diffLines('hola\nmundo\n', '');
  assert.equal(deleted.filter((o) => o.type === 'delete').length, 2);

  const oldTxt = 'linea 1\r\n  linea   2 \r\nlinea 3\r\n';
  const newTxt = 'linea 1\nlinea 2\nlinea nueva\n';
  const ignoreWs = DiffEngine.diffLines(oldTxt, newTxt, { ignoreWhitespace: true });
  assert.equal(ignoreWs.filter((o) => o.type === 'equal').length, 2);
  assert.equal(ignoreWs.filter((o) => o.type === 'delete').length, 1);
  assert.equal(ignoreWs.filter((o) => o.type === 'insert').length, 1);
});

test('DiffEngine: wordDiff español, buildHunks, buildSplitRows y buildSplitHunks', () => {
  const wd = DiffEngine.wordDiff(
    'La política de años anteriores expiraba en enero.',
    'La normativa de años anteriores expirará en marzo.'
  );
  assert.ok(wd.similarity >= 0.35);
  assert.ok(wd.oldParts.some((p) => p.changed && p.text.includes('política')));
  assert.ok(wd.newParts.some((p) => p.changed && p.text.includes('normativa')));

  const linesA = Array.from({ length: 24 }, (_, i) => `Fila estable ${i + 1}`);
  const linesB = linesA.slice();
  linesB[12] = 'Fila modificada 13';
  const ops = DiffEngine.annotateWordDiffs(DiffEngine.diffLines(linesA.join('\n'), linesB.join('\n')));

  const hunks = DiffEngine.buildHunks(ops, 3);
  assert.ok(hunks.some((h) => h.type === 'collapsed' && h.count > 0));

  const splitRows = DiffEngine.buildSplitRows(ops);
  const splitHunks = DiffEngine.buildSplitHunks(splitRows, 3);
  assert.ok(splitHunks.some((h) => h.type === 'collapsed' && h.count > 0));
  const reconstructedCount = splitHunks.reduce((acc, it) => acc + (it.type === 'row' ? 1 : it.rows.length), 0);
  assert.equal(reconstructedCount, splitRows.length);
});

test('Seguridad CWE-400: Myers lineal con 4000x4000 divergentes sin agotar memoria', () => {
  const bigA = Array.from({ length: 4000 }, (_, i) => `LINE_A_${i}`).join('\n');
  const bigB = Array.from({ length: 4000 }, (_, i) => `LINE_B_${i}`).join('\n');
  const t0 = Date.now();
  const lineOps = DiffEngine.diffLines(bigA, bigB);
  assert.ok(Date.now() - t0 < 250);
  assert.deepEqual(lineOps.filter((o) => o.type !== 'insert').map((o) => o.text), bigA.split('\n'));
  assert.deepEqual(lineOps.filter((o) => o.type !== 'delete').map((o) => o.text), bigB.split('\n'));

  const wordsA = Array.from({ length: 4000 }, (_, i) => `wa${i}`).join(' ');
  const wordsB = Array.from({ length: 4000 }, (_, i) => `wb${i}`).join(' ');
  const t1 = Date.now();
  const wd = DiffEngine.wordDiff(wordsA, wordsB);
  assert.ok(Date.now() - t1 < 250);
  assert.equal(wd.oldParts.map((p) => p.text).join(''), wordsA);
  assert.equal(wd.newParts.map((p) => p.text).join(''), wordsB);
});

test('IterationModel: parsing, orden numérico natural, metadatos y pares por defecto', () => {
  assert.equal(IterationModel.parseIterationFolderName('iteracion_1').number, 1);
  assert.equal(IterationModel.parseIterationFolderName('iteración_2').number, 2);
  assert.equal(IterationModel.parseIterationFolderName('iteracion_10').number, 10);
  assert.equal(IterationModel.parseIterationFolderName('ronda_3').number, 3);
  assert.equal(IterationModel.parseIterationFolderName('antes'), null);

  const sorted = IterationModel.sortIterations([
    { id: 'iteracion_10', number: 10 },
    { id: 'iteracion_2', number: 2 },
    { id: 'iteracion_1', number: 1 }
  ]);
  assert.deepEqual(sorted.map((x) => x.id), ['iteracion_1', 'iteracion_2', 'iteracion_10']);

  const pair3 = IterationModel.getDefaultComparisonPair(sorted);
  assert.deepEqual(pair3, { baseId: 'iteracion_2', targetId: 'iteracion_10' });

  const pair1 = IterationModel.getDefaultComparisonPair([{ id: 'iteracion_1', number: 1 }]);
  assert.deepEqual(pair1, { baseId: null, targetId: 'iteracion_1' });

  assert.equal(IterationModel.getDefaultBaseForTarget(sorted, 'iteracion_1'), null);
  assert.equal(IterationModel.getDefaultBaseForTarget(sorted, 'iteracion_2'), 'iteracion_1');

  const meta = IterationModel.normalizeIterationMeta('{"status":"approved","title":"Final"}', 'iteracion_3', 3);
  assert.equal(meta.status, 'approved');
  assert.equal(meta.title, 'Final');

  const fallbackMeta = IterationModel.normalizeIterationMeta('{"status":"invalid"}', 'iteracion_4', 4);
  assert.equal(fallbackMeta.status, 'in_review');
  assert.equal(fallbackMeta.title, 'Iteración 4');
});

test('ProjectLoader: autodetección single-project, multi-project, wrapper proyectos/ y rechazo legacy', () => {
  // Single project
  const single = ProjectLoader.classifyWorkspaceEntries([
    { relativePath: 'mi-proyecto/project.json', text: '{"name":"Mi Proyecto"}' },
    { relativePath: 'mi-proyecto/iteracion_1/doc.md', text: '# v1' },
    { relativePath: 'mi-proyecto/iteracion_2/doc.md', text: '# v2' },
    { relativePath: 'mi-proyecto/iteracion_2/iteration.json', text: '{"status":"approved"}' },
    { relativePath: 'mi-proyecto/iteracion_2/feedback/feedback_ana.json', text: '{"comments":[]}' }
  ]);
  assert.equal(single.ok, true);
  assert.equal(single.mode, 'single-project');
  assert.equal(single.projects.length, 1);
  assert.equal(single.projects[0].name, 'Mi Proyecto');
  assert.equal(single.projects[0].iterations.length, 2);
  assert.equal(single.projects[0].iterations[1].meta.status, 'approved');
  assert.equal(single.projects[0].iterations[1].feedbackJsonEntries.length, 1);

  // Multi project directly
  const multi = ProjectLoader.classifyWorkspaceEntries([
    { relativePath: 'root/proj_a/iteracion_1/a.md', text: '# A1' },
    { relativePath: 'root/proj_b/iteracion_1/b.md', text: '# B1' },
    { relativePath: 'root/proj_b/iteracion_2/b.md', text: '# B2' }
  ]);
  assert.equal(multi.ok, true);
  assert.equal(multi.mode, 'multi-project');
  assert.equal(multi.projects.length, 2);

  // Repo root with proyectos/ wrapper
  const wrapped = ProjectLoader.classifyWorkspaceEntries([
    { relativePath: 'repo/comparador.html', text: '<html></html>' },
    { relativePath: 'repo/src/App.jsx', text: 'ignored' },
    { relativePath: 'repo/proyectos/alpha/iteracion_1/doc.md', text: '# Alpha' },
    { relativePath: 'repo/proyectos/beta/iteracion_1/doc.md', text: '# Beta' }
  ]);
  assert.equal(wrapped.ok, true);
  assert.equal(wrapped.mode, 'multi-project');
  assert.equal(wrapped.projects.length, 2);
  assert.deepEqual(wrapped.projects[0].dirSegments, ['proyectos', 'alpha']);

  // Legacy antes/ + despues/ MUST be rejected (no legacy fallback)
  const legacy = ProjectLoader.classifyWorkspaceEntries([
    { relativePath: 'old_bundle/antes/doc.md', text: '# Viejo' },
    { relativePath: 'old_bundle/despues/doc.md', text: '# Nuevo' },
    { relativePath: 'old_bundle/feedback/a.json', text: '{"comments":[]}' }
  ]);
  assert.equal(legacy.ok, false);
  assert.ok(legacy.error.includes('iteracion_1'));
});

test('ProjectLoader: integración real sobre proyectos/ (ambos proyectos, iteraciones, imágenes, feedback y baselineOnly)', () => {
  const entries = walkDisk(PROYECTOS_DIR, 'proyectos');
  const ws = ProjectLoader.classifyWorkspaceEntries(entries);
  assert.equal(ws.ok, true);
  assert.equal(ws.mode, 'multi-project');
  assert.equal(ws.projects.length, 2);

  const corp = ws.projects.find((p) => p.id === 'documentacion-corporativa');
  assert.ok(corp);
  assert.equal(corp.iterations.length, 3);
  assert.deepEqual(corp.iterations.map((i) => i.id), ['iteracion_1', 'iteracion_2', 'iteracion_3']);
  assert.equal(corp.iterations[0].meta.status, 'archived');
  assert.equal(corp.iterations[1].meta.status, 'changes_requested');
  assert.equal(corp.iterations[2].meta.status, 'in_review');

  // Default pair is iteracion_2 -> iteracion_3
  const defPair = IterationModel.getDefaultComparisonPair(corp.iterations);
  assert.deepEqual(defPair, { baseId: 'iteracion_2', targetId: 'iteracion_3' });

  // Arbitrary pair: iteracion_1 -> iteracion_3
  const cmp13 = ProjectLoader.computeComparison(corp.iterations[0].textMap, corp.iterations[2].textMap, { includeNonMd: false });
  assert.ok(cmp13.stats.changedFiles >= 3);

  // Baseline mode on iteracion_1
  const cmpBase = ProjectLoader.computeComparison({}, corp.iterations[0].textMap, { baselineOnly: true });
  assert.equal(cmpBase.stats.baselineOnly, true);
  assert.ok(cmpBase.files.length >= 3);
  assert.ok(cmpBase.files.every((f) => f.status === 'baseline' && f.additions === 0 && f.deletions === 0));

  const baseBlocks = MarkdownVisualDiff.diffMarkdownBlocks('', corp.iterations[0].textMap['politica-vacaciones.md'], {
    baselineOnly: true,
    docPath: 'politica-vacaciones.md',
    afterAssets: corp.iterations[0].assets
  });
  assert.ok(baseBlocks.length > 0 && baseBlocks.every((b) => b.status === 'equal'));

  // Assets check in iteracion_2
  assert.ok(corp.iterations[1].assets['img/flujo-vacaciones.png']);
  assert.ok(corp.iterations[1].assets['guias/img/canal-chat.png']);

  // Inherited open threads from iteracion_2 into iteracion_3 (with AI reply in iteracion_3!)
  const mgr = FeedbackManager.createManager({ initialAuthor: 'Tester' });
  mgr.importFeedbackPayloads(corp.iterations[2].feedbackJsonEntries.map((e) => ({ filename: e.filename, data: e.rawText })));
  const inh = mgr.importInheritedBasePayloads(
    corp.iterations[1].feedbackJsonEntries.map((e) => ({ filename: e.filename, data: e.rawText })),
    'iteracion_2'
  );
  assert.ok(inh.inheritedRoots >= 5);
  assert.equal(mgr.isDirty(), false, 'Heredar hilos abiertos no debe marcar sin guardar');
  assert.ok(mgr.getReplies('cmt_sample_maria_2').some((r) => r.author === 'Asistente IA'));

  // Relocate inherited comments onto iteracion_2 -> iteracion_3 diff
  const cmp23 = ProjectLoader.computeComparison(corp.iterations[1].textMap, corp.iterations[2].textMap, { includeNonMd: true });
  const pvFile = cmp23.files.find((f) => f.path === 'politica-vacaciones.md');
  const pvComments = mgr.getComments({ file: 'politica-vacaciones.md', onlyRoot: true });
  const reloc = CommentRelocator.relocateCommentsForFile(pvComments, pvFile);
  assert.equal(reloc['cmt_sample_maria_1'].status, 'fuzzy');
  assert.equal(reloc['cmt_sample_maria_2'].status, 'relocated');
  assert.equal(reloc['cmt_sample_carlos_2'].status, 'projected');
});

test('FeedbackManager: carry-over excluye heredados intactos al exportar solo autor actual pero conserva resoluciones/respuestas', () => {
  const mgr = FeedbackManager.createManager({ initialAuthor: 'María López' });
  const basePayload = JSON.stringify({
    schemaVersion: '1.2',
    reviewer: 'María López',
    comments: [
      { id: 'c_open', file: 'doc.md', scope: 'file', category: 'blocker', author: 'María López', text: 'Bloqueante abierto', updatedAt: '2026-12-10T10:00:00Z' },
      { id: 'c_closed', file: 'doc.md', scope: 'file', category: 'suggestion', author: 'María López', text: 'Ya resuelto', updatedAt: '2026-12-10T10:00:00Z' }
    ],
    resolutions: {
      c_closed: { status: 'resolved', by: 'María López', at: '2026-12-11T10:00:00Z', note: 'Hecho' }
    }
  });

  const res = mgr.importInheritedBasePayloads([{ filename: 'base.json', data: basePayload }], 'iteracion_1');
  assert.equal(res.inheritedRoots, 1);
  assert.equal(mgr.isDirty(), false);

  // Untouched inherited comment by same author should NOT be exported in onlyCurrentAuthor
  const emptyExport = mgr.exportFeedbackJson({ onlyCurrentAuthor: true, totalFiles: 1 });
  assert.equal(emptyExport.comments.length, 0);

  // Resolving the inherited comment DOES export the resolution!
  mgr.setCommentResolution('c_open', 'resolved', 'Verificado');
  const resolvedExport = mgr.exportFeedbackJson({ onlyCurrentAuthor: true, totalFiles: 1 });
  assert.equal(resolvedExport.resolutions.c_open.status, 'resolved');
});

test('Seguridad CWE-79: sanitizeUrl y renderInlineMarkdown bloquean XSS y protocolos peligrosos', () => {
  const blocked = [
    '\x01javascript:alert(1)',
    'java\tscript:alert(1)',
    '\x08vbscript:msgbox(1)',
    'data:text/html,<script>alert(1)</script>',
    '//evil.example/payload',
    '\\\\evil.example\\share'
  ];
  for (const raw of blocked) {
    assert.equal(MarkdownVisualDiff.sanitizeUrl(raw), '#');
  }
  // markdown-it rejects javascript:/vbscript:/data: during parse (rendering inert plain text)
  // while protocol-relative URLs like //evil.example/payload are sanitized to '#' by sanitizeUrl().
  const rendered = MarkdownVisualDiff.renderInlineMarkdown('[Click](\x01javascript:alert(1)) y [Bad](//evil.example/payload) y [Ok](https://example.com)');
  assert.ok(!/<a\b[^>]*href=["'][^"']*javascript:/i.test(rendered));
  assert.ok(rendered.includes('href="#"'));
  assert.ok(rendered.includes('href="https://example.com"'));
});

test('Seguridad CWE-1236: exportStatusSummaryCsv neutraliza fórmulas', () => {
  const rawCsv = FeedbackManager.exportStatusSummaryCsv({
    rows: [
      {
        semaphore: { icon: '🟢', label: 'Listo' },
        path: '=HYPERLINK("https://evil","click")',
        status: 'modified',
        additions: 5,
        deletions: 2,
        reviewers: ['\t=1+1'],
        counts: { blocker: 0, question: 0, suggestion: 0, approval: 0, resolved: 0, total: 0 }
      }
    ]
  });
  const cells = rawCsv.replace(/^\uFEFF/, '').split('\r\n')[1].split(';');
  assert.equal(cells[1], '"\'=HYPERLINK(""https://evil"",""click"")"');
  assert.equal(cells[3], '"5"');
  assert.equal(cells[5], '"\'\t=1+1"');
});

test('AutoRefreshController: defaults (30s), normalización y ciclo de vida', async () => {
  assert.equal(AutoRefreshController.DEFAULT_INTERVAL_SEC, 30);
  assert.equal(AutoRefreshController.normalizeIntervalSec(2), 5);
  assert.equal(AutoRefreshController.normalizeIntervalSec(9999), 3600);

  const storage = createMemoryStorage();
  const timers = new Map();
  let nextId = 1;
  let ticks = 0;
  let canRunFlag = true;
  const ctrl = AutoRefreshController.create({
    storage,
    canRun: () => canRunFlag,
    setIntervalFn: (fn, ms) => { const id = nextId++; timers.set(id, { fn, ms }); return id; },
    clearIntervalFn: (id) => timers.delete(id),
    onTick: () => { ticks++; return Promise.resolve('ok'); }
  });
  const st = ctrl.sync();
  assert.equal(st.running, true);
  assert.equal([...timers.values()][0].ms, 30000);
  ctrl.setIntervalSec(15);
  assert.equal([...timers.values()][0].ms, 15000);
  await ctrl.triggerNow();
  assert.equal(ticks, 1);
  ctrl.stop();
  assert.equal(timers.size, 0);
});

test('SnapshotExporter v2.0 y comparador.html compilado autocontenido', () => {
  assert.ok(fs.existsSync(HTML_PATH), 'Debe existir comparador.html compilado');
  const rawHtml = fs.readFileSync(HTML_PATH, 'utf8');

  assert.ok(!/<script[^>]+src=/i.test(rawHtml), 'No debe tener scripts externos');
  assert.ok(!/<link[^>]+href=["']https?:/i.test(rawHtml), 'No debe depender de hojas de estilo externas');
  assert.ok(rawHtml.includes('id="embedded-diff-data"'), 'Debe incluir contenedor JSON de snapshot');
  assert.ok(rawHtml.includes('id="root"'), 'Debe incluir punto de montaje React #root');
  assert.ok(rawHtml.includes('beforeunload'), 'Debe incluir protección beforeunload');

  const closeScripts = (rawHtml.match(/<\/script>/gi) || []).length;
  assert.equal(closeScripts, 2, 'Exactamente 2 etiquetas </script> de cierre reales');
  assert.ok(/<script id="embedded-diff-data" type="application\/json">null<\/script>/i.test(rawHtml));

  const trickyMd = '```html\n<script>alert("xss")</script>\n```\n$$100 $& $1';
  const project = {
    id: 'demo',
    name: 'Demo Proyecto',
    description: 'Prueba snapshot v2.0',
    meta: { schemaVersion: '2.0', name: 'Demo Proyecto' },
    sharedAssets: {},
    iterations: [
      { id: 'iteracion_1', number: 1, meta: { id: 'iteracion_1', number: 1, title: 'Iter 1', status: 'archived' }, textMap: { 'a.md': '# Base' }, assets: {}, feedbackJsonEntries: [] },
      { id: 'iteracion_2', number: 2, meta: { id: 'iteracion_2', number: 2, title: 'Iter 2', status: 'in_review' }, textMap: { 'a.md': trickyMd }, assets: {}, feedbackJsonEntries: [] }
    ]
  };
  const snap = SnapshotExporter.buildProjectSnapshotPayload({
    project,
    selectedBaseId: 'iteracion_1',
    selectedTargetId: 'iteracion_2',
    includeAllIterations: true,
    includeComments: true,
    currentTargetFeedbackJson: { schemaVersion: '1.2', comments: [{ id: 'c1', text: '</script>$$' }] },
    reportMeta: { title: 'Snap v2', note: 'Nota' }
  });

  const exportedHtml = SnapshotExporter.buildSnapshotHtml(rawHtml, snap);
  const match = exportedHtml.match(/<script id="embedded-diff-data" type="application\/json">([\s\S]*?)<\/script>/i);
  assert.ok(match && !match[1].includes('</script>'));

  const recovered = SnapshotExporter.parseEmbeddedSnapshotFromHtml(exportedHtml);
  assert.equal(recovered.schemaVersion, '2.0');
  assert.equal(recovered.project.iterations.length, 2);
  assert.equal(recovered.project.iterations[1].textMap['a.md'], trickyMd);
  assert.equal(JSON.parse(recovered.project.iterations[1].feedbackJsonEntries[0].rawText).comments[0].text, '</script>$$');
});

test('FeedbackManager: getOpenBlockers y borradores recuperables por proyecto::iteración', () => {
  const storage = createMemoryStorage();
  const mgr = FeedbackManager.createManager({ initialAuthor: 'Lucía', storage });
  mgr.setStorageKey('comparador_draft::projA::iteracion_2');

  const b1 = mgr.addComment({ file: 'b.md', scope: 'line', lineNumber: 4, category: 'blocker', text: 'B1' });
  mgr.addComment({ file: 'a.md', scope: 'file', category: 'blocker', text: 'B2' });
  mgr.addComment({ file: 'a.md', scope: 'file', category: 'suggestion', text: 'S1' });
  assert.equal(mgr.getOpenBlockers().length, 2);
  assert.equal(mgr.getOpenBlockers()[0].file, 'a.md');

  // Resolve one blocker
  mgr.setCommentResolution(b1.id, 'resolved');
  assert.equal(mgr.getOpenBlockers().length, 1);

  // Draft should exist in storage while dirty
  const draft = mgr.peekDraft('comparador_draft::projA::iteracion_2');
  assert.ok(draft && draft.dirty && draft.comments.length === 3);

  // Simulate reload on a fresh manager
  const mgr2 = FeedbackManager.createManager({ initialAuthor: 'Lucía', storage });
  const peeked = mgr2.peekDraft('comparador_draft::projA::iteracion_2');
  mgr2.clearAll({ keepDraft: true });
  mgr2.setStorageKey('comparador_draft::projA::iteracion_2');
  mgr2.applyDraft(peeked);
  assert.equal(mgr2.isDirty(), true);
  assert.equal(mgr2.getComments({ onlyRoot: true }).length, 3);
  assert.equal(mgr2.getOpenBlockers().length, 1);

  // Saving clears draft
  mgr2.markSaved();
  assert.equal(mgr2.peekDraft('comparador_draft::projA::iteracion_2'), null);
});

test('MarkdownVisualDiff: alertas corporativas [!NOTE], [!TIP], [!IMPORTANT], [!WARNING], [!CAUTION] y protección XSS', () => {
  const md = [
    '> [!NOTE]',
    '> Información de referencia.',
    '',
    '> [!TIP]',
    '> Consejo práctico con **negrita**.',
    '',
    '> [!WARNING]',
    '> Atención <script>alert(1)</script>.'
  ].join('\n');

  const blocks = MarkdownVisualDiff.diffMarkdownBlocks('', md, { baselineOnly: true });
  assert.equal(blocks.length, 3);
  assert.equal(blocks[0].type, 'alert');
  assert.ok(blocks[0].html.includes('md-alert-note') && blocks[0].html.includes('Nota'));
  assert.ok(blocks[1].html.includes('md-alert-tip') && blocks[1].html.includes('<strong>negrita</strong>'));
  assert.ok(blocks[2].html.includes('md-alert-warning') && !blocks[2].html.includes('<script>'));

  const modBlocks = MarkdownVisualDiff.diffMarkdownBlocks(
    '> [!IMPORTANT]\n> Plazo de 5 días.',
    '> [!IMPORTANT]\n> Plazo de 10 días.'
  );
  assert.equal(modBlocks[0].status, 'modified');
  assert.ok(modBlocks[0].html.includes('md-alert-important') && modBlocks[0].html.includes('<ins class="md-ins">10</ins>'));
});

test('ProjectLoader: evolución de archivo, detección en disco de iteration.json/nueva iteración y creación de proyecto', async () => {
  const entries = walkDisk(PROYECTOS_DIR, 'proyectos');
  const ws = ProjectLoader.classifyWorkspaceEntries(entries);
  const corp = ws.projects.find((p) => p.id === 'documentacion-corporativa');

  const evo = ProjectLoader.computeFileEvolution(corp, 'politica-vacaciones.md');
  assert.equal(evo.length, 3);
  assert.equal(evo[0].status, 'baseline');
  assert.equal(evo[1].status, 'modified');
  assert.equal(evo[2].status, 'modified');

  const evoAdded = ProjectLoader.computeFileEvolution(corp, 'guias/nuevo-canal-soporte.md');
  assert.equal(evoAdded[0].status, 'absent');
  assert.equal(evoAdded[1].status, 'added');

  // Slug validation
  assert.equal(ProjectLoader.slugifyProjectName('Manual de Seguridad 2027!'), 'manual-de-seguridad-2027');
  assert.equal(ProjectLoader.isValidProjectSlug('manual-2027'), true);
  assert.equal(ProjectLoader.isValidProjectSlug('../evil'), false);

  // Mock writable FS handle for createProjectInHandle & scanProjectUpdatesFromHandle
  const makeMemoryDir = (initial = {}) => {
    const map = new Map(Object.entries(initial));
    return {
      kind: 'directory',
      _map: map,
      async *entries() { for (const pair of map.entries()) yield pair; },
      async getDirectoryHandle(name, opts) {
        if (!map.has(name)) {
          if (opts && opts.create) map.set(name, makeMemoryDir());
          else throw new Error(`Missing dir ${name}`);
        }
        return map.get(name);
      },
      async getFileHandle(name, opts) {
        if (!map.has(name)) {
          if (opts && opts.create) {
            const node = {
              kind: 'file',
              _content: '',
              async getFile() { return { size: node._content.length, async text() { return node._content; } }; },
              async createWritable() { return { async write(s) { node._content = String(s); }, async close() {} }; }
            };
            map.set(name, node);
          } else {
            throw new Error(`Missing file ${name}`);
          }
        }
        return map.get(name);
      }
    };
  };

  const rootHandle = makeMemoryDir({ proyectos: makeMemoryDir() });
  const created = await ProjectLoader.createProjectInHandle(rootHandle, ['proyectos'], {
    slug: 'qa-demo',
    name: 'QA Demo',
    description: 'Proyecto de prueba',
    author: 'Tester'
  });
  assert.equal(created.id, 'qa-demo');
  assert.equal(created.iterations.length, 1);
  assert.equal(created.iterations[0].meta.status, 'draft');
  await assert.rejects(
    () => ProjectLoader.createProjectInHandle(rootHandle, ['proyectos'], { slug: '../escape', name: 'Bad' }),
    /inválido/i
  );

  // Simulate remote status update on iteracion_1 + new iteracion_2 added on disk
  const projHandle = await ProjectLoader.resolveSubdirHandle(rootHandle, ['proyectos', 'qa-demo'], false);
  const iter1Handle = await projHandle.getDirectoryHandle('iteracion_1', { create: false });
  const im1 = await iter1Handle.getFileHandle('iteration.json', { create: false });
  const w1 = await im1.createWritable();
  await w1.write(JSON.stringify({ schemaVersion: '2.0', id: 'iteracion_1', number: 1, title: 'Iter 1', status: 'approved', updatedAt: '2026-12-21T19:30:00Z', updatedBy: 'Carlos' }));
  await w1.close();

  const iter2Handle = await projHandle.getDirectoryHandle('iteracion_2', { create: true });
  const d2 = await iter2Handle.getFileHandle('doc.md', { create: true });
  const wd2 = await d2.createWritable();
  await wd2.write('# Nueva iteración 2\n');
  await wd2.close();

  const scan = await ProjectLoader.scanProjectUpdatesFromHandle(rootHandle, created);
  assert.equal(scan.updatedMetas.length, 1);
  assert.equal(scan.updatedMetas[0].nextMeta.status, 'approved');
  assert.equal(scan.newIterations.length, 1);
  assert.equal(scan.newIterations[0].id, 'iteracion_2');
});

test('ProjectSummary: resumen ejecutivo multi-iteración y acta Markdown', () => {
  const entries = walkDisk(PROYECTOS_DIR, 'proyectos');
  const ws = ProjectLoader.classifyWorkspaceEntries(entries);
  const corp = ws.projects.find((p) => p.id === 'documentacion-corporativa');

  const summary = ProjectSummary.buildProjectExecutiveSummary(corp);
  assert.equal(summary.totals.totalIterations, 3);
  assert.equal(summary.rows[0].isBaseline, true);
  assert.equal(summary.rows[2].isLatest, true);
  assert.ok(summary.totals.latestOpenBlockers >= 1);

  const md = ProjectSummary.exportProjectSummaryMarkdown(summary);
  assert.ok(md.includes('# Acta Ejecutiva de Proyecto: Documentación Corporativa 2026'));
  assert.ok(md.includes('iteracion_3'));
  assert.ok(md.includes('Puntos críticos abiertos en la última iteración'));
});

test('DiffEngine e3bef2c: orden canónico Myers (delete antes que insert) en politica-vacaciones.md', () => {
  const entries = walkDisk(PROYECTOS_DIR, 'proyectos');
  const ws = ProjectLoader.classifyWorkspaceEntries(entries);
  const corp = ws.projects.find((p) => p.id === 'documentacion-corporativa');
  const oldMd = corp.iterations[0].textMap['politica-vacaciones.md'];
  const newMd = corp.iterations[1].textMap['politica-vacaciones.md'];

  // Verify raw edit ordering: no insert immediately before delete
  const ops = DiffEngine.diffLines(oldMd, newMd);
  for (let i = 1; i < ops.length; i++) {
    assert.ok(
      !(ops[i - 1].type === 'insert' && ops[i].type === 'delete'),
      `Se encontró insert antes de delete en índice ${i}`
    );
  }
  assert.deepEqual(ops.filter((o) => o.type !== 'insert').map((o) => o.text), oldMd.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n'));
  assert.deepEqual(ops.filter((o) => o.type !== 'delete').map((o) => o.text), newMd.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n'));

  // Blockquote L23 and ordered list L27 should be modified (not separated del + ins)
  const blocks = MarkdownVisualDiff.diffMarkdownBlocks(oldMd, newMd);
  const bq = blocks.find((b) => b.type === 'blockquote');
  assert.ok(bq && bq.status === 'modified', 'Blockquote debería detectarse como modified');
  const ol = blocks.find((b) => b.type === 'list' && b.html.includes('<ol'));
  assert.ok(ol && ol.status === 'modified', 'Lista ordenada debería detectarse como modified');
});

test('MarkdownVisualDiff 03895bf: inline diff enriquecido, frontmatter YAML, listas anidadas, bloques de código, cleanHtml y TOC H1-H4', () => {
  // Rich inline diff preserving <strong> and neutralizing XSS
  const rich = MarkdownVisualDiff.renderInlineWordDiff(
    'Texto **importante** con [enlace](javascript:alert(1)) y <script>x</script>',
    'Texto **actualizado** con [enlace](https://example.com) y ok'
  );
  assert.ok(rich.html.includes('<strong>'));
  assert.ok(rich.html.includes('<del class="md-del">') && rich.html.includes('<ins class="md-ins">'));
  assert.ok(!/<a\b[^>]*href=["'][^"']*javascript:/i.test(rich.html));
  assert.ok(!rich.html.includes('<script>'));
  assert.ok(rich.html.includes('href="https://example.com"'));

  // YAML frontmatter diff
  const oldDoc = [
    '---',
    'title: Guía',
    'version: "1.0"',
    'legacy: si',
    '---',
    '',
    '# Título principal',
    '',
    '## Sección 2',
    '',
    '### Subsección 2.1',
    '',
    '#### Detalle 2.1.1',
    '',
    '- Nivel 1',
    '  continuación indentada',
    '  - Nivel 2',
    '',
    '```yaml',
    'service: api',
    'timeout: 30',
    '```'
  ].join('\n');

  const newDoc = [
    '---',
    'title: Guía',
    'version: "2.0"',
    'estado: revision',
    '---',
    '',
    '# Título principal',
    '',
    '## Sección 2',
    '',
    '### Subsección 2.1',
    '',
    '#### Detalle 2.1.1',
    '',
    '- Nivel 1',
    '  continuación indentada',
    '  - Nivel 2 modificado',
    '',
    '```yaml',
    'service: api',
    'timeout: 60',
    '```'
  ].join('\n');

  const blocks = MarkdownVisualDiff.diffMarkdownBlocks(oldDoc, newDoc);
  const fm = blocks.find((b) => b.type === 'frontmatter');
  assert.ok(fm && fm.status === 'modified');
  assert.ok(fm.html.includes('md-frontmatter-table'));
  assert.ok(fm.html.includes('tbl-cell-mod'));
  assert.ok(fm.html.includes('tbl-row-del') && fm.html.includes('tbl-row-add'));

  const list = blocks.find((b) => b.type === 'list');
  assert.ok(list && list.html.includes('continuación indentada'));
  assert.ok(list.html.includes('<ul>') && list.cleanHtml.includes('Nivel 2 modificado'));

  const code = blocks.find((b) => b.type === 'code');
  assert.ok(code && code.html.includes('md-code-wrap') && code.html.includes('md-code-lang'));
  assert.ok(code.html.includes('md-code-diff') && code.html.includes('is-del') && code.html.includes('is-add'));
  assert.ok(code.cleanHtml && !code.cleanHtml.includes('is-del'));

  // TOC H1-H4
  const toc = MarkdownVisualDiff.extractToc(blocks, {}, () => false);
  assert.equal(toc.length, 4);
  assert.deepEqual(toc.map((t) => t.level), [1, 2, 3, 4]);
});

test('ProjectLoader 03895bf: detección de renombrado en showcase y modos rápidos 1/2 archivos', () => {
  const entries = walkDisk(PROYECTOS_DIR, 'proyectos');
  const ws = ProjectLoader.classifyWorkspaceEntries(entries);
  const corp = ws.projects.find((p) => p.id === 'documentacion-corporativa');

  const cmp12 = ProjectLoader.computeComparison(corp.iterations[0].textMap, corp.iterations[1].textMap, { includeNonMd: true });
  const ren = cmp12.files.find((f) => f.status === 'renamed');
  assert.ok(ren, 'Debe detectar el archivo renombrado en iteracion_1 -> iteracion_2');
  assert.equal(ren.oldPath, 'protocolo-teletrabajo.md');
  assert.equal(ren.path, 'politicas/normativa-trabajo-remoto.md');
  assert.ok(cmp12.stats.renamedFiles >= 1);

  // Single-file virtual workspace
  const one = ProjectLoader.buildProjectFromSingleFile({ name: 'nota.md', text: '# Hola\nMundo\n' });
  assert.equal(one.ok, true);
  assert.equal(one.virtual, true);
  assert.equal(one.projects[0].iterations.length, 1);
  assert.equal(one.projects[0].iterations[0].textMap['nota.md'], '# Hola\nMundo\n');

  // Two-file virtual workspace
  const two = ProjectLoader.buildProjectFromTwoFiles(
    { name: 'v1.md', text: '# Base\n' },
    { name: 'v2.md', text: '# Revisada\n' }
  );
  assert.equal(two.ok, true);
  assert.equal(two.virtual, true);
  assert.equal(two.projects[0].iterations.length, 2);
});

test('Flujo IA 9c063f6: procedencia origin/round, exportUnifiedDiff y exportCriticMarkup', () => {
  const mgr = FeedbackManager.createManager({ initialAuthor: 'Elena Torres' });
  const c1 = mgr.addComment({
    file: 'doc.md',
    scope: 'line',
    side: 'after',
    lineNumber: 2,
    category: 'suggestion',
    text: 'Actualizar valor',
    suggestion: { originalText: 'semanal', proposedText: 'diaria' }
  });
  assert.equal(c1.origin, 'human');
  const r1 = mgr.addReply(c1.id, { text: 'Propuesta lista en ronda 2.', author: 'Asistente IA', round: 2 });
  assert.equal(r1.origin, 'ai');
  assert.equal(r1.round, 2);

  // Unified diff export
  const oldTxt = '# Doc\nValidación semanal.\n';
  const newTxt = '# Doc\nValidación diaria.\n';
  const fileRec = { path: 'politicas/normativa.md', oldPath: 'normativa.md', status: 'renamed', oldText: oldTxt, newText: newTxt };
  const udiff = DiffEngine.exportUnifiedDiff(fileRec);
  assert.ok(udiff.includes('--- a/normativa.md'));
  assert.ok(udiff.includes('+++ b/politicas/normativa.md'));
  assert.ok(udiff.includes('-Validación semanal.'));
  assert.ok(udiff.includes('+Validación diaria.'));

  // CriticMarkup export
  const critic = FeedbackManager.exportCriticMarkup(
    { path: 'doc.md', oldText: oldTxt, newText: newTxt },
    mgr.getComments({ onlyRoot: true }),
    {}
  );
  assert.ok(critic.includes('{~~Validación semanal.~>Validación diaria.~~}'));
  assert.ok(critic.includes('{>>Elena Torres [SUGERENCIA]:'));
});

test('UX & Hooks: SHORTCUTS_LIST completo y pista de comparador interactivo en imágenes modificadas', () => {
  const flatKeys = SHORTCUTS_LIST.flatMap((g) => g.items.map((it) => it.keys));
  assert.ok(flatKeys.some((k) => k.includes('Ctrl / ⌘ + S')));
  assert.ok(flatKeys.some((k) => k.includes('Alt + Shift + ↑')));
  assert.ok(flatKeys.includes('?'));
  assert.ok(flatKeys.includes('Esc'));

  const md = '![Flujo](img/flujo.png)\n';
  const blocks = MarkdownVisualDiff.diffMarkdownBlocks(md, md, {
    docPath: 'politica.md',
    beforeAssets: { 'img/flujo.png': 'data:image/png;base64,AAA=' },
    afterAssets: { 'img/flujo.png': 'data:image/png;base64,BBB=' },
    beforeLabel: 'iteracion_2',
    afterLabel: 'iteracion_3'
  });
  const imgBlk = blocks.find((b) => b.status === 'modified');
  assert.ok(imgBlk, 'Debe detectar imagen modificada entre iteraciones');
  assert.ok(imgBlk.html.includes('md-img-diff-grid'));
  assert.ok(imgBlk.html.includes('md-img-diff-hint'));
});

test('Carry-over recalculado: FeedbackManager y CommentRelocator preservan metadata carryOver y estado de verificación', () => {
  const mgr = FeedbackManager.createManager({ initialAuthor: 'María López' });
  const carryPayload = JSON.stringify({
    schemaVersion: '1.2',
    reviewer: 'Carry-over Automático',
    comments: [
      {
        id: 'cmt_co_1',
        parentId: null,
        file: 'politicas/normativa.md',
        scope: 'line',
        side: 'after',
        lineNumber: 2,
        excerpt: 'Antigüedad mínima de 3 meses.',
        anchor: { lineNumber: 2, side: 'after', exactText: 'Antigüedad mínima de 3 meses.', contextBefore: '# Norma', contextAfter: '', sectionHeading: '# Norma' },
        category: 'question',
        author: 'María López',
        origin: 'human',
        text: '¿Aplica en prueba?',
        inheritedFrom: 'iteracion_2',
        carryOver: {
          fromIteration: 'iteracion_2',
          firstIteration: 'iteracion_1',
          status: 'fuzzy',
          note: 'Texto editado (original L2)',
          previousFile: 'normativa-old.md',
          previousLine: 2,
          renamedFrom: 'normativa-old.md'
        },
        updatedAt: '2026-12-10T10:00:00.000Z'
      }
    ],
    resolutions: {}
  });

  mgr.importFeedbackPayloads([{ filename: 'feedback_carryover.json', data: carryPayload }]);
  const loaded = mgr.getComments({ onlyRoot: true })[0];
  assert.equal(loaded.inheritedFrom, 'iteracion_2');
  assert.equal(loaded.carryOver.status, 'fuzzy');
  assert.equal(loaded.carryOver.firstIteration, 'iteracion_1');

  // Untouched carried-over comment is excluded from onlyCurrentAuthor export
  assert.equal(mgr.exportFeedbackJson({ onlyCurrentAuthor: true, totalFiles: 1 }).comments.length, 0);

  // Deduplicates against importInheritedBasePayloads
  const inh = mgr.importInheritedBasePayloads([{ filename: 'old.json', data: carryPayload }], 'iteracion_2');
  assert.equal(inh.inheritedRoots, 0);

  // CommentRelocator surfaces carryOver.status === 'fuzzy' even in baseline-only mode when line matches exactly
  const reloc = CommentRelocator.relocateCommentForFile(loaded, {
    path: 'politicas/normativa.md',
    oldText: '',
    newText: '# Norma\nAntigüedad mínima de 3 meses.\n',
    ops: []
  });
  assert.equal(reloc.lineNumber, 2);
  assert.equal(reloc.status, 'fuzzy');

  // Baseline-only mode maps carryOver.status === 'on_deleted' to outdated bar
  const relocDel = CommentRelocator.relocateCommentForFile({
    ...loaded,
    carryOver: { ...loaded.carryOver, status: 'on_deleted', note: 'Línea eliminada' }
  }, { path: 'politicas/normativa.md', oldText: '', newText: '# Norma\n', ops: [] });
  assert.equal(relocDel.status, 'outdated');

  // Editing promotes carried-over comment into current author's export
  mgr.updateComment('cmt_co_1', { text: 'Editado por María' });
  assert.equal(mgr.exportFeedbackJson({ onlyCurrentAuthor: true, totalFiles: 1 }).comments.length, 1);
});

test('Perf Phase 1: pre-filtro Dice en renombrados y short-circuit de archivos idénticos', () => {
  const makeDoc = (seed) => Array.from({ length: 120 }, (_, i) => `Seccion_${seed}_${i} texto_${seed}_${i * 7} detalle_${seed}`).join('\n');
  const beforeMap = { 'sin-cambios.md': '# Igual\nLinea dos\n' };
  const afterMap = { 'sin-cambios.md': '# Igual\nLinea dos\n' };

  // 10 unrelated deleted vs 20 unrelated added large docs + 1 exact rename + 1 modified rename
  for (let i = 0; i < 10; i++) beforeMap[`old-${i}.md`] = makeDoc(`del${i}`);
  for (let j = 0; j < 20; j++) afterMap[`new-${j}.md`] = makeDoc(`add${j}`);
  const exactDoc = makeDoc('exact_rename');
  beforeMap['viejo-exacto.md'] = exactDoc;
  afterMap['carpeta/nuevo-exacto.md'] = exactDoc;
  const baseMod = Array.from({ length: 40 }, (_, i) => `Clausula comun ${i} sobre politica corporativa`).join('\n');
  beforeMap['viejo-mod.md'] = baseMod;
  afterMap['carpeta/nuevo-mod.md'] = baseMod.replace('Clausula comun 0', 'Clausula revisada 0');

  const t0 = performance.now();
  const cmp = ProjectLoader.computeComparison(beforeMap, afterMap);
  const elapsedMs = performance.now() - t0;

  assert.equal(cmp.stats.unchangedFiles, 1);
  const unchanged = cmp.files.find((f) => f.path === 'sin-cambios.md');
  assert.equal(unchanged.status, 'unchanged');
  assert.equal(unchanged.ops.length, 2);
  assert.equal(unchanged.hunks[0].type, 'collapsed');
  assert.equal(unchanged.splitRows.length, 2);

  assert.equal(cmp.stats.renamedFiles, 2);
  const renExact = cmp.files.find((f) => f.path === 'carpeta/nuevo-exacto.md');
  const renMod = cmp.files.find((f) => f.path === 'carpeta/nuevo-mod.md');
  assert.equal(renExact.oldPath, 'viejo-exacto.md');
  assert.equal(renExact.similarity, 1);
  assert.equal(renMod.oldPath, 'viejo-mod.md');
  assert.ok(renMod.similarity >= 0.60 && renMod.similarity < 1);
  assert.ok(elapsedMs < 500, `Expected fast rename pre-filter, took ${elapsedMs.toFixed(1)} ms`);
});

test('Perf Phase 4: lectura paralela con lazyAssets, progress y extracción de imágenes referenciadas', async () => {
  let imageGetFileCalls = 0;
  const fakeImgHandle = {
    kind: 'file',
    async getFile() {
      imageGetFileCalls++;
      return { size: 10, name: 'diagrama.png' };
    }
  };
  const fakeMdHandle = {
    kind: 'file',
    async getFile() {
      return {
        size: 40,
        async text() {
          return '# Guia\n![Flujo](../img/diagrama.png)\n';
        }
      };
    }
  };
  const makeDir = (map) => ({
    kind: 'directory',
    async *entries() {
      for (const [k, v] of Object.entries(map)) yield [k, v];
    }
  });
  const rootHandle = makeDir({
    iteracion_1: makeDir({
      guias: makeDir({ 'uso.md': fakeMdHandle }),
      img: makeDir({ 'diagrama.png': fakeImgHandle, 'no-usada.png': fakeImgHandle })
    })
  });

  const progressCalls = [];
  const entries = await ProjectLoader.readFromDirectoryHandle(rootHandle, '', {
    lazyAssets: true,
    onProgress: (p) => progressCalls.push(p)
  });

  assert.equal(imageGetFileCalls, 0, 'Lazy images must not call getFile() during initial folder scan');
  assert.ok(progressCalls.length >= 2);
  assert.equal(progressCalls[progressCalls.length - 1].loaded, 1);
  assert.equal(progressCalls[progressCalls.length - 1].imagesDeferred, 2);

  const ws = ProjectLoader.classifyWorkspaceEntries(entries);
  assert.equal(ws.ok, true);
  const iter1 = ws.projects[0].iterations[0];
  assert.ok(iter1.assetLoaders['img/diagrama.png']);
  assert.ok(iter1.assetLoaders['img/no-usada.png']);
  assert.equal(iter1.assets['img/diagrama.png'], undefined);

  const refs = ProjectLoader.extractReferencedAssetPaths(
    'guias/uso.md',
    '![Flujo](../img/diagrama.png)\n<img src="local.png" />\n![Web](https://example.com/a.png)'
  );
  assert.ok(refs.includes('img/diagrama.png'));
  assert.ok(refs.includes('guias/local.png'));
  assert.equal(refs.some((r) => r.includes('example.com')), false);
});

test('markdown-it paridad CommonMark/GFM (1-9): vallas, math, escapes en tabla, énfasis anidado, listas, HTML crudo, alertas y token.map', () => {
  // 1. Vallas ~~~ y ```` (4 backticks) conteniendo # no es heading y ``` internos
  const fenceDoc = [
    '~~~',
    '# no es heading',
    '~~~',
    '',
    '````markdown',
    '# tampoco heading',
    '```js',
    'const x = 1;',
    '```',
    '````'
  ].join('\n');
  const fenceBlocks = MarkdownVisualDiff.parseMarkdownBlocks(fenceDoc);
  assert.equal(fenceBlocks.length, 2);
  assert.equal(fenceBlocks[0].type, 'code');
  assert.equal(fenceBlocks[0].code, '# no es heading');
  assert.equal(fenceBlocks[1].type, 'code');
  assert.equal(fenceBlocks[1].info, 'markdown');
  assert.ok(fenceBlocks[1].code.includes('# tampoco heading'));
  assert.ok(fenceBlocks[1].code.includes('```js'));
  assert.ok(!fenceBlocks.some((b) => b.type === 'heading'));

  // 2. Bloques ```math preservando info === 'math' y contenido literal
  const mathDoc = ['```math', 'E = mc^2', '\\sum_{i=1}^n i = \\frac{n(n+1)}{2}', '```'].join('\n');
  const mathBlocks = MarkdownVisualDiff.parseMarkdownBlocks(mathDoc);
  assert.equal(mathBlocks.length, 1);
  assert.equal(mathBlocks[0].type, 'code');
  assert.equal(mathBlocks[0].info, 'math');
  assert.equal(mathBlocks[0].lang, 'math');
  assert.equal(mathBlocks[0].code, 'E = mc^2\n\\sum_{i=1}^n i = \\frac{n(n+1)}{2}');

  // 3. Tablas GFM con pipe escapado (\|), \\| y \\\|
  // Comportamiento exacto verificado en markdown-it 15.3.0 (idéntico a markdown-it-py 4.2.0):
  // escapedSplit() solo comprueba si el carácter inmediatamente anterior a '|' es '\' (no cuenta paridad)
  // y elimina una única '\'. Por ello:
  //   - '1\|2'   -> celda '1|2'   -> renderiza '1|2'
  //   - '3\\|4'  -> celda '3\|4'  -> sigue siendo UNA sola celda y el escape inline renderiza '3|4'
  //   - '5\\\|6' -> celda '5\\|6' -> sigue siendo UNA sola celda y el escape inline renderiza '5\|6'
  const tblDoc = [
    '| Expr | Valor |',
    '| --- | --- |',
    '| 1\\|2 | ok |',
    '| 3\\\\|4 | doble |',
    '| 5\\\\\\|6 | triple |'
  ].join('\n');
  const tblBlocks = MarkdownVisualDiff.parseMarkdownBlocks(tblDoc);
  assert.equal(tblBlocks.length, 1);
  assert.equal(tblBlocks[0].type, 'table');
  assert.deepEqual(tblBlocks[0].header, ['Expr', 'Valor']);
  assert.deepEqual(tblBlocks[0].rows, [
    ['1|2', 'ok'],
    ['3\\|4', 'doble'],
    ['5\\\\|6', 'triple']
  ]);
  const tblRendered = MarkdownVisualDiff.diffMarkdownBlocks('', tblDoc, { baselineOnly: true })[0].html;
  assert.ok(tblRendered.includes('<td>1|2</td>'));
  assert.ok(tblRendered.includes('<td>3|4</td>'));
  assert.ok(tblRendered.includes('<td>5\\|6</td>'));

  // 4. Énfasis anidado (**negrita *cursiva* y `código`**, ~~tachado~~)
  const emphHtml = MarkdownVisualDiff.renderInlineMarkdown('**negrita *cursiva* y `código`** ~~tachado~~');
  assert.equal(
    emphHtml,
    '<strong>negrita <em>cursiva</em> y <code>código</code></strong> <del>tachado</del>'
  );
  const emphDiff = MarkdownVisualDiff.renderInlineWordDiff(
    '**negrita *cursiva* y `uno`** ~~viejo~~',
    '**negrita *cursiva* y `dos`** ~~nuevo~~'
  );
  assert.ok(emphDiff.html.includes('<strong>') && emphDiff.html.includes('<em>') && emphDiff.html.includes('<code>'));
  assert.ok(emphDiff.html.includes('<del>') || emphDiff.html.includes('<del class="md-del">'));
  assert.ok(!emphDiff.html.includes('**'));

  // 5. Listas cortadas por párrafo/tabla y distinto marcador (- seguido de *)
  const listDoc = [
    '- uno',
    '- dos',
    '',
    'Párrafo separador',
    '',
    '- tres',
    '',
    '| A | B |',
    '| - | - |',
    '| 1 | 2 |',
    '',
    '- cuatro',
    '* cinco'
  ].join('\n');
  const listBlocks = MarkdownVisualDiff.parseMarkdownBlocks(listDoc);
  assert.deepEqual(
    listBlocks.map((b) => b.type),
    ['list', 'paragraph', 'list', 'table', 'list', 'list']
  );
  assert.deepEqual(listBlocks[4].items, ['cuatro']);
  assert.deepEqual(listBlocks[5].items, ['cinco']);

  // 6. HTML crudo escapado y no ejecutado (html: false)
  const xssDoc = '<script>alert(1)</script>\n\n<img src="x" onerror="alert(2)">';
  const xssBlocks = MarkdownVisualDiff.diffMarkdownBlocks('', xssDoc, { baselineOnly: true });
  assert.equal(xssBlocks.length, 2);
  assert.ok(!xssBlocks[0].html.includes('<script>'));
  assert.ok(xssBlocks[0].html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(!xssBlocks[1].html.includes('<img '));
  assert.ok(xssBlocks[1].html.includes('&lt;img '));

  // 7. Comentario HTML escapado/inerte sin romper el AST ni contaminar encabezados
  const cmtDoc = '<!-- vcx:recorte-inicio -->\n\n# Encabezado limpio\n\n<!-- vcx:recorte-fin -->';
  const cmtBlocks = MarkdownVisualDiff.diffMarkdownBlocks('', cmtDoc, { baselineOnly: true });
  assert.equal(cmtBlocks.length, 3);
  assert.ok(cmtBlocks[0].html.includes('&lt;!-- vcx:recorte-inicio --&gt;'));
  assert.equal(cmtBlocks[1].type, 'heading');
  assert.equal(cmtBlocks[1].text, 'Encabezado limpio');
  assert.ok(cmtBlocks[2].html.includes('&lt;!-- vcx:recorte-fin --&gt;'));
  const toc = MarkdownVisualDiff.extractToc(cmtBlocks, {}, () => false);
  assert.equal(toc.length, 1);
  assert.equal(toc[0].text, 'Encabezado limpio');

  // 8. Alertas [!NOTE]..[!CAUTION] aplicadas tras el parseo de blockquote
  const allAlertsDoc = [
    '> [!NOTE]\n> n1',
    '',
    '> [!TIP]\n> t1',
    '',
    '> [!IMPORTANT]\n> i1',
    '',
    '> [!WARNING]\n> w1',
    '',
    '> [!CAUTION]\n> c1',
    '',
    '> ```\n> [!NOTE]\n> ```'
  ].join('\n');
  const alertBlocks = MarkdownVisualDiff.diffMarkdownBlocks('', allAlertsDoc, { baselineOnly: true });
  assert.deepEqual(
    alertBlocks.slice(0, 5).map((b) => b.type),
    ['alert', 'alert', 'alert', 'alert', 'alert']
  );
  assert.ok(alertBlocks[0].html.includes('md-alert-note'));
  assert.ok(alertBlocks[1].html.includes('md-alert-tip'));
  assert.ok(alertBlocks[2].html.includes('md-alert-important'));
  assert.ok(alertBlocks[3].html.includes('md-alert-warning'));
  assert.ok(alertBlocks[4].html.includes('md-alert-caution'));
  // Un marcador dentro de una valla de código dentro de blockquote NO es una alerta
  assert.equal(alertBlocks[5].type, 'blockquote');

  // 9. Mapeo de líneas 1-based (startLine / endLine) con frontmatter YAML delante
  const mappedDoc = [
    '---',            // L1
    'title: Prueba',  // L2
    'version: 2',     // L3
    '---',            // L4
    '',               // L5
    '# Título',       // L6
    '',               // L7
    'Línea A',        // L8
    'Línea B',        // L9
    '',               // L10
    '```math',        // L11
    'a + b = c',      // L12
    '```'             // L13
  ].join('\n');
  const mappedBlocks = MarkdownVisualDiff.parseMarkdownBlocks(mappedDoc);
  assert.equal(mappedBlocks.length, 4);
  assert.equal(mappedBlocks[0].type, 'frontmatter');
  assert.equal(mappedBlocks[0].startLine, 1);
  assert.equal(mappedBlocks[0].endLine, 4);
  assert.equal(mappedBlocks[1].type, 'heading');
  assert.equal(mappedBlocks[1].startLine, 6);
  assert.equal(mappedBlocks[1].endLine, 6);
  assert.equal(mappedBlocks[2].type, 'paragraph');
  assert.equal(mappedBlocks[2].startLine, 8);
  assert.equal(mappedBlocks[2].endLine, 9);
  assert.equal(mappedBlocks[3].type, 'code');
  assert.equal(mappedBlocks[3].startLine, 11);
  assert.equal(mappedBlocks[3].endLine, 13);
});

test('Opción B: etiquetas <img> seguras se reconstruyen con resolveImageSrc manteniendo html: false', () => {
  const ctx = {
    docPath: 'guias/guia.md',
    afterAssets: { 'img/flujo.png': 'data:image/png;base64,AAA=' }
  };

  // Safe <img> tag resolves Data URL and preserves allowlisted width
  const safeHtml = MarkdownVisualDiff.renderInlineMarkdown(
    '<img src="../img/flujo.png" alt="Diagrama" width="420">',
    ctx
  );
  assert.ok(safeHtml.includes('<span class="md-img-wrap">'));
  assert.ok(safeHtml.includes('src="data:image/png;base64,AAA="'));
  assert.ok(safeHtml.includes('alt="Diagrama"'));
  assert.ok(safeHtml.includes('width="420"'));
  assert.ok(safeHtml.includes('data-img-path="img/flujo.png"'));

  // Self-closing safe <img> tag
  const selfClosing = MarkdownVisualDiff.renderInlineMarkdown(
    '<img src="../img/flujo.png" width="300"/>',
    ctx
  );
  assert.ok(selfClosing.includes('width="300"'));
  assert.ok(selfClosing.includes('src="data:image/png;base64,AAA="'));

  // Event handlers (onerror / ONLOAD) stay fully escaped as inert text
  const onErr = MarkdownVisualDiff.renderInlineMarkdown('<img src="x" onerror="alert(1)">', ctx);
  assert.ok(!onErr.includes('<img '));
  assert.ok(onErr.includes('&lt;img '));
  const onLoad = MarkdownVisualDiff.renderInlineMarkdown('<img src="../img/flujo.png" ONLOAD="alert(2)">', ctx);
  assert.ok(!onLoad.includes('<img '));
  assert.ok(onLoad.includes('&lt;img '));

  // Dangerous schemes never produce an <img> tag
  const jsImg = MarkdownVisualDiff.renderInlineMarkdown('<img src="javascript:alert(1)" alt="bad">', ctx);
  assert.ok(!jsImg.includes('<img '));
  assert.ok(jsImg.includes('md-img-missing'));

  // Code spans never render <img> tags
  const codeImg = MarkdownVisualDiff.renderInlineMarkdown('`<img src="../img/flujo.png" width="420">`', ctx);
  assert.ok(!codeImg.includes('<img '));
  assert.ok(codeImg.includes('<code>&lt;img '));
});
