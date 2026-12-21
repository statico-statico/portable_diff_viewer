import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_DIR = path.resolve(__dirname, '..');
const HTML_PATH = path.join(PROJECT_DIR, 'comparador.html');

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem(k) { return store.has(k) ? store.get(k) : null; },
    setItem(k, v) { store.set(k, String(v)); },
    removeItem(k) { store.delete(k); },
    clear() { store.clear(); }
  };
}

function loadComparadorApi() {
  const html = fs.readFileSync(HTML_PATH, 'utf8');
  const scriptMatches = [...html.matchAll(/<script(?![^>]*type="application\/json")[^>]*>([\s\S]*?)<\/script>/gi)];
  assert.ok(scriptMatches.length >= 1, 'Debe existir el script principal en comparador.html');
  const jsCode = scriptMatches[scriptMatches.length - 1][1];

  const context = {
    window: {},
    URLSearchParams,
    Set,
    Map,
    Int32Array,
    Uint8Array,
    Math,
    Date,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    Promise,
    console
  };
  context.window = context;
  context.globalThis = context;

  vm.createContext(context);
  vm.runInContext(jsCode, context, { filename: 'comparador.inline.js' });

  assert.ok(context.__COMPARADOR_API__, '__COMPARADOR_API__ debe exponerse para tests');
  return { api: context.__COMPARADOR_API__, rawHtml: html };
}

const { api, rawHtml } = loadComparadorApi();
const { DiffEngine, MarkdownVisualDiff, FolderLoader, FeedbackManager, SnapshotExporter, AutoRefreshController } = api;

const toHost = (v) => JSON.parse(JSON.stringify(v));

test('DiffEngine: archivos idénticos y vacíos', () => {
  assert.deepEqual(toHost(DiffEngine.diffLines('', '')), []);

  const eq = DiffEngine.diffLines('uno\ndos\n', 'uno\ndos\n');
  assert.equal(eq.length, 2);
  assert.ok(eq.every((o) => o.type === 'equal'));

  const added = DiffEngine.diffLines('', 'hola\nmundo\n');
  assert.equal(added.filter((o) => o.type === 'insert').length, 2);

  const deleted = DiffEngine.diffLines('hola\nmundo\n', '');
  assert.equal(deleted.filter((o) => o.type === 'delete').length, 2);
});

test('DiffEngine: inserciones, eliminaciones, CRLF vs LF e ignorar espacios', () => {
  const oldTxt = 'linea 1\r\n  linea   2 \r\nlinea 3\r\n';
  const newTxt = 'linea 1\nlinea 2\nlinea nueva\n';

  const strict = DiffEngine.diffLines(oldTxt, newTxt, { ignoreWhitespace: false });
  assert.equal(strict.filter((o) => o.type === 'delete').length, 2);
  assert.equal(strict.filter((o) => o.type === 'insert').length, 2);

  const ignoreWs = DiffEngine.diffLines(oldTxt, newTxt, { ignoreWhitespace: true });
  assert.equal(ignoreWs.filter((o) => o.type === 'equal').length, 2);
  assert.equal(ignoreWs.filter((o) => o.type === 'delete').length, 1);
  assert.equal(ignoreWs.filter((o) => o.type === 'insert').length, 1);
});

test('DiffEngine: rendimiento con archivos grandes y fallback MAX_D', () => {
  const base = Array.from({ length: 1600 }, (_, i) => `Línea estable número ${i + 1}`);
  const modified = base.slice();
  modified[500] = 'Línea editada 501';
  modified.splice(1000, 0, 'Línea intercalada');

  const t0 = Date.now();
  const ops = DiffEngine.diffLines(base.join('\n'), modified.join('\n'));
  const elapsed = Date.now() - t0;

  assert.ok(elapsed < 1000, `Diff grande tardó demasiado: ${elapsed}ms`);
  assert.equal(ops.filter((o) => o.type === 'insert').length, 2);
  assert.equal(ops.filter((o) => o.type === 'delete').length, 1);

  // Extreme divergence > MAX_D triggers fallback without throwing
  const bigA = Array.from({ length: 4500 }, (_, i) => `A_${i}`).join('\n');
  const bigB = Array.from({ length: 4500 }, (_, i) => `B_${i}`).join('\n');
  const bigOps = DiffEngine.diffLines(bigA, bigB);
  assert.ok(bigOps.length > 0);
});

test('DiffEngine: wordDiff en español (tildes, ñ) y umbral de similitud', () => {
  const wd = DiffEngine.wordDiff(
    'La política de años anteriores expiraba en enero.',
    'La normativa de años anteriores expirará en marzo.'
  );
  assert.ok(wd.similarity >= 0.35);
  assert.ok(wd.oldParts.some((p) => p.changed && p.text.includes('política')));
  assert.ok(wd.newParts.some((p) => p.changed && p.text.includes('normativa')));

  const ops = DiffEngine.annotateWordDiffs([
    { type: 'delete', oldLine: 1, newLine: null, text: 'Completamente distinto uno dos tres' },
    { type: 'insert', oldLine: null, newLine: 1, text: 'Otro texto nada relacionado cuatro cinco' }
  ]);
  assert.equal(ops[0].wordParts, undefined, 'No debe emparejar líneas sin similitud suficiente');
});

test('DiffEngine: buildHunks colapsa contexto largo y buildSplitRows alinea pares', () => {
  const linesA = Array.from({ length: 20 }, (_, i) => `Línea estable número ${i + 1}`);
  const linesB = linesA.slice();
  linesB[10] = 'Línea modificada número 11';

  const ops = DiffEngine.annotateWordDiffs(DiffEngine.diffLines(linesA.join('\n'), linesB.join('\n')));
  const hunks = DiffEngine.buildHunks(ops, 3);
  assert.ok(hunks.some((h) => h.type === 'collapsed' && h.count > 0));

  const split = DiffEngine.buildSplitRows(ops);
  const modRow = split.find((r) => r.left && r.left.type === 'delete' && r.right && r.right.type === 'insert');
  assert.ok(modRow, 'Debe alinear línea eliminada e insertada en la misma fila lado a lado');
});

test('FolderLoader: detección automática de carpeta única (antes/, despues/, feedback/) y filtros', () => {
  const entries = [
    { relativePath: 'revision_q1/comparador.html', text: '<html></html>' },
    { relativePath: 'revision_q1/Antes/doc.md', text: '# Viejo' },
    { relativePath: 'revision_q1/Después/doc.md', text: '# Nuevo' },
    { relativePath: 'revision_q1/Antes/notas.txt', text: 'nota 1' },
    { relativePath: 'revision_q1/Después/notas.txt', text: 'nota 2' },
    { relativePath: 'revision_q1/Antes/imagen.png', text: 'binary' },
    { relativePath: 'revision_q1/Antes/.git/config', text: 'ignored' },
    { relativePath: 'revision_q1/Antes/bin.dat', text: 'abc\u0000def' },
    { relativePath: 'revision_q1/feedback/ana.json', text: '{"comments":[]}' },
    { relativePath: 'revision_q1/feedback/luis.json', text: '{"comments":[]}' }
  ];

  const bundle = FolderLoader.classifyBundleEntries(entries);
  assert.equal(bundle.rootName, 'revision_q1');
  assert.equal(bundle.beforeMap['doc.md'], '# Viejo');
  assert.equal(bundle.afterMap['doc.md'], '# Nuevo');
  assert.equal(bundle.beforeMap['imagen.png'], undefined);
  assert.equal(bundle.beforeMap['.git/config'], undefined);
  assert.equal(bundle.beforeMap['bin.dat'], undefined);
  assert.equal(bundle.feedbackJsonEntries.length, 2);

  const mdOnly = FolderLoader.computeComparison(bundle.beforeMap, bundle.afterMap, { includeNonMd: false });
  assert.equal(mdOnly.files.length, 1);
  assert.equal(mdOnly.files[0].path, 'doc.md');

  const withTxt = FolderLoader.computeComparison(bundle.beforeMap, bundle.afterMap, { includeNonMd: true });
  assert.equal(withTxt.files.length, 2);
});

test('MarkdownVisualDiff: renderizado de tablas GFM, listas y protección XSS', () => {
  const oldMd = [
    '# Título',
    '',
    '| Rol | Días |',
    '| --- | --- |',
    '| Ventas | 22 |',
    '| Soporte | 23 |'
  ].join('\n');

  const newMd = [
    '# Título actualizado',
    '',
    '| Rol | Días |',
    '| --- | --- |',
    '| Ventas | 23 |',
    '| Dirección | 25 |'
  ].join('\n');

  const blocks = MarkdownVisualDiff.diffMarkdownBlocks(oldMd, newMd);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].status, 'modified');
  assert.ok(blocks[0].html.includes('<ins class="md-ins">'));
  assert.equal(blocks[1].type, 'table');
  assert.equal(blocks[1].status, 'modified');
  assert.ok(blocks[1].html.includes('tbl-cell-mod'));
  assert.ok(blocks[1].html.includes('tbl-row-del'));
  assert.ok(blocks[1].html.includes('tbl-row-add'));

  // XSS tests
  const xssMd = 'Hola <script>alert(1)</script> y [peligro](javascript:alert(2))';
  const rendered = MarkdownVisualDiff.renderInlineMarkdown(xssMd);
  assert.ok(!rendered.includes('<script>'));
  assert.ok(rendered.includes('&lt;script&gt;'));
  assert.ok(!rendered.includes('javascript:'));
});

test('SnapshotExporter: round-trip seguro con </script> y patrones $$ en Markdown', () => {
  const trickyMd = 'Ejemplo:\n```html\n<script>alert("xss")</script>\n```\nPrecio: $$100 $& $1 <!-- comentario -->';
  const snap = {
    schemaVersion: '1.0',
    generatedAt: '2026-12-14T12:00:00.000Z',
    reportMeta: { title: 'Test Snapshot', note: 'Nota' },
    beforeLabel: 'antes',
    afterLabel: 'despues',
    beforeMap: { 'tricky.md': 'antes' },
    afterMap: { 'tricky.md': trickyMd },
    feedback: { schemaVersion: '1.0', comments: [{ id: 'c1', text: '</script>$$' }] }
  };

  const exportedHtml = SnapshotExporter.buildSnapshotHtml(rawHtml, snap);
  // Ensure the embedded script tag is not prematurely closed by </script> inside JSON
  const match = exportedHtml.match(/<script id="embedded-diff-data" type="application\/json">([\s\S]*?)<\/script>/i);
  assert.ok(match, 'La etiqueta embedded-diff-data debe existir intacta');
  assert.ok(!match[1].includes('</script>'), 'No debe quedar </script> sin escapar dentro del JSON embebido');

  const recovered = SnapshotExporter.parseEmbeddedSnapshotFromHtml(exportedHtml);
  assert.equal(recovered.afterMap['tricky.md'], trickyMd);
  assert.equal(recovered.feedback.comments[0].text, '</script>$$');
});

test('FeedbackManager: resolución de autor (#user / ?user / storage), nombre de archivo, estado sin guardar y fusión N-JSON', () => {
  const storage = createMemoryStorage();
  assert.deepEqual(
    toHost(FeedbackManager.resolveInitialAuthor({ hash: '#user=Mar%C3%ADa_L%C3%B3pez', search: '?user=Otro' }, storage)),
    { author: 'María_López', source: 'url-param' }
  );
  assert.deepEqual(
    toHost(FeedbackManager.resolveInitialAuthor({ hash: '', search: '?user=Carlos' }, storage)),
    { author: 'Carlos', source: 'url-param' }
  );
  storage.setItem(FeedbackManager.AUTHOR_STORAGE_KEY, 'Guardado Local');
  assert.deepEqual(
    toHost(FeedbackManager.resolveInitialAuthor({ hash: '', search: '' }, storage)),
    { author: 'Guardado Local', source: 'stored' }
  );

  assert.equal(
    FeedbackManager.buildFeedbackFilename('María López'),
    'feedback_maria_lopez.json'
  );
  assert.equal(
    FeedbackManager.buildFeedbackFilename(''),
    'feedback_anonimo.json'
  );
  assert.equal(
    FeedbackManager.buildFeedbackFilename('María López', { includeDate: true, date: new Date('2026-12-14T10:00:00Z') }),
    'feedback_maria_lopez_2026-12-14.json'
  );

  const mgr = FeedbackManager.createManager({ initialAuthor: 'Ana Gómez', storage });
  assert.equal(mgr.isDirty(), false);

  // Import N JSONs does NOT mark dirty
  const res = mgr.importFeedbackPayloads([
    {
      filename: 'f1.json',
      data: JSON.stringify({
        schemaVersion: '1.0',
        reviewer: 'María',
        reviewedPaths: ['a.md'],
        comments: [
          { id: 'c1', file: 'a.md', category: 'question', author: 'María', text: 'v1', updatedAt: '2026-12-14T09:00:00Z' }
        ]
      })
    },
    {
      filename: 'f2.json',
      data: JSON.stringify({
        schemaVersion: '1.0',
        reviewer: 'María',
        comments: [
          { id: 'c1', file: 'a.md', category: 'question', author: 'María', text: 'v2 editado', updatedAt: '2026-12-14T10:00:00Z' },
          { id: 'c2', file: 'b.md', category: 'approval', author: 'Carlos', text: 'ok', updatedAt: '2026-12-14T10:05:00Z' }
        ]
      })
    },
    { filename: 'broken.json', data: '{not valid json' }
  ]);

  assert.equal(res.importedFiles, 2);
  assert.equal(res.skippedInvalid, 1);
  assert.equal(res.addedComments, 2);
  assert.equal(res.updatedComments, 1);
  assert.equal(mgr.getComments().length, 2);
  assert.equal(mgr.getComments({ file: 'a.md' })[0].text, 'v2 editado');
  assert.equal(mgr.isDirty(), false, 'Importar feedback de otros no debe marcar sin guardar');

  // Adding a user comment marks dirty
  const added = mgr.addComment({
    file: 'a.md',
    scope: 'line',
    side: 'after',
    lineNumber: 5,
    excerpt: 'Texto ejemplo',
    category: 'blocker',
    text: 'Revisar cifra'
  });
  assert.equal(mgr.isDirty(), true);
  assert.equal(mgr.getDirtyCount(), 1);

  // Exporting onlyCurrentAuthor keeps only Ana's comment
  const mineOnly = mgr.exportFeedbackJson({ onlyCurrentAuthor: true, totalFiles: 3 });
  assert.equal(mineOnly.schemaVersion, '1.2');
  assert.equal(mineOnly.comments.length, 1);
  assert.equal(mineOnly.comments[0].author, 'Ana Gómez');
  assert.equal(mineOnly.summary.byCategory.blocker, 1);

  mgr.updateComment(added.id, { text: 'Revisar cifra urgente', category: 'suggestion' });
  assert.equal(mgr.getComments({ file: 'a.md' }).find((c) => c.id === added.id).text, 'Revisar cifra urgente');

  const mdSum = mgr.exportMarkdownSummary({ reportMeta: { title: 'Test' } });
  assert.ok(mdSum.includes('Revisar cifra urgente'));

  mgr.markSaved();
  assert.equal(mgr.isDirty(), false);
  assert.equal(mgr.getDirtyCount(), 0);

  mgr.deleteComment(added.id);
  assert.equal(mgr.isDirty(), true);
});

test('Integración: carga real de carpetas antes/, despues/ y feedback/ de muestra', () => {
  function walkDisk(dir, prefix) {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        out.push(...walkDisk(full, rel));
      } else if (entry.isFile()) {
        if (FolderLoader.isImageFile(rel)) {
          out.push({ relativePath: rel, isAsset: true, dataUrl: 'data:image/png;base64,' + fs.readFileSync(full).toString('base64') });
        } else {
          out.push({ relativePath: rel, text: fs.readFileSync(full, 'utf8') });
        }
      }
    }
    return out;
  }

  const diskEntries = [
    ...walkDisk(path.join(PROJECT_DIR, 'antes'), 'antes'),
    ...walkDisk(path.join(PROJECT_DIR, 'despues'), 'despues'),
    ...walkDisk(path.join(PROJECT_DIR, 'feedback'), 'feedback')
  ];

  const bundle = FolderLoader.classifyBundleEntries(diskEntries);
  assert.ok(bundle.feedbackJsonEntries.length >= 2, 'Debe cargar al menos los 2 JSON de muestra');

  const cmpMd = FolderLoader.computeComparison(bundle.beforeMap, bundle.afterMap, { includeNonMd: false });
  const byPath = Object.fromEntries(cmpMd.files.map((f) => [f.path, f]));

  assert.equal(byPath['politica-vacaciones.md'].status, 'modified');
  assert.equal(byPath['guias/onboarding-clientes.md'].status, 'modified');
  assert.equal(byPath['tarifas-2026.md'].status, 'unchanged');
  assert.equal(byPath['procedimiento-antiguo.md'].status, 'deleted');
  assert.equal(byPath['guias/nuevo-canal-soporte.md'].status, 'added');
  assert.equal(byPath['notas-internas.txt'], undefined);

  const cmpAll = FolderLoader.computeComparison(bundle.beforeMap, bundle.afterMap, { includeNonMd: true });
  assert.equal(cmpAll.files.find((f) => f.path === 'notas-internas.txt').status, 'modified');

  // Verify table blockIndex matches sample comment & PNG assets resolve and diff visually
  assert.ok(bundle.beforeAssets['img/flujo-vacaciones.png'], 'Debe cargar PNG de antes/');
  assert.ok(bundle.afterAssets['img/flujo-vacaciones.png'], 'Debe cargar PNG de despues/');
  assert.notEqual(bundle.beforeAssets['img/flujo-vacaciones.png'], bundle.afterAssets['img/flujo-vacaciones.png']);
  assert.ok(bundle.afterAssets['guias/img/canal-chat.png'], 'Debe cargar PNG en subcarpeta guias/img/');

  const pvBlocks = MarkdownVisualDiff.diffMarkdownBlocks(
    byPath['politica-vacaciones.md'].oldText,
    byPath['politica-vacaciones.md'].newText,
    {
      docPath: 'politica-vacaciones.md',
      beforeAssets: bundle.beforeAssets,
      afterAssets: bundle.afterAssets,
      sharedAssets: bundle.sharedAssets
    }
  );
  const tableBlock = pvBlocks.find((b) => b.type === 'table');
  assert.ok(tableBlock, 'politica-vacaciones.md debe tener un bloque tabla');
  const imgBlock = pvBlocks.find((b) => b.excerpt.includes('flujo-vacaciones.png'));
  assert.ok(imgBlock && imgBlock.status === 'modified' && imgBlock.html.includes('md-img-diff-grid'), 'El PNG modificado debe mostrar comparativa visual');

  const mgr = FeedbackManager.createManager({ initialAuthor: 'Tester' });
  const imp = mgr.importFeedbackPayloads(
    bundle.feedbackJsonEntries.map((f) => ({ filename: f.filename, data: f.rawText }))
  );
  assert.ok(imp.importedFiles >= 2);
  assert.ok(imp.addedComments >= 5);
  const authors = toHost(mgr.getAuthors());
  assert.ok(authors.includes('Carlos Ruiz') && authors.includes('María López'));
});

test('Autocontención y protección de salida en comparador.html', () => {
  assert.ok(!/<script[^>]+src=/i.test(rawHtml), 'No debe tener scripts externos');
  assert.ok(!/<link[^>]+href=["']https?:/i.test(rawHtml), 'No debe depender de hojas de estilo CDN externas');
  assert.ok(rawHtml.includes('beforeunload'), 'Debe registrar advertencia beforeunload para feedback sin guardar');
  assert.ok(rawHtml.includes('INITIAL_SHELL_HTML'), 'Debe capturar la plantilla limpia para exportar snapshots');
  assert.ok(rawHtml.includes('id="embedded-diff-data"'), 'Debe incluir el contenedor JSON de snapshot');
  assert.ok(rawHtml.includes('id="btn-refresh-feedback"'), 'Debe incluir el botón visible de refrescar feedback');
  assert.ok(rawHtml.includes('id="auto-refresh-control"'), 'Debe incluir el contenedor de auto-refresco');
  assert.ok(rawHtml.includes('id="chk-auto-refresh"'), 'Debe incluir el selector para activar/desactivar auto-refresco');
  assert.ok(rawHtml.includes('id="input-auto-refresh-sec"'), 'Debe incluir el campo editable de segundos para auto-refresco');
  assert.ok(rawHtml.includes('id="drop-feedback-only"'), 'Debe incluir la zona de carga opcional de feedback/ en Opciones avanzadas');
  assert.ok(rawHtml.includes('id="input-feedback-dir"'), 'Debe incluir el input de carpeta feedback/ en Opciones avanzadas');
  assert.ok(rawHtml.includes('id="selection-popover"'), 'Debe incluir popover de selección inline');
  assert.ok(rawHtml.includes('id="btn-sel-comment"') && rawHtml.includes('id="btn-sel-suggest"'), 'Debe incluir botones de comentar y proponer cambio sobre selección');
  assert.ok(rawHtml.includes('id="modal-ai-export"') && rawHtml.includes('id="btn-open-ai-export"'), 'Debe incluir modal y botón de exportación para IA');
  assert.ok(!rawHtml.includes('Aplicar a despues'), 'comparador.html debe mantenerse estrictamente de solo lectura sobre despues/');
  assert.ok(rawHtml.includes('id="auto-refresh-notifications"'), 'Debe incluir contenedor de notificaciones abajo-izquierda');
  assert.ok(rawHtml.includes('id="modal-image-lightbox"'), 'Debe incluir visor lightbox para ampliar imágenes');
  assert.ok(rawHtml.includes('ar-notif-card') && rawHtml.includes('md-img-diff-grid'), 'Debe incluir estilos de tarjetas de notificación y diff visual de imágenes');
  assert.ok(rawHtml.includes('data-context="full"') && rawHtml.includes('data-context="changes"'), 'Debe incluir selector Completo / Solo cambios');
  assert.ok(rawHtml.includes('comment-bubble-btn'), 'Debe incluir burbujas colapsables de comentarios');
  assert.ok(rawHtml.includes('refreshFeedbackFromDisk'), 'Debe refrescar feedback automáticamente al guardar');
});

test('MarkdownVisualDiff: orden de bloques preservado al final de onboarding-clientes.md (Fase 4 -> Fase 5 -> Lista)', () => {
  const oldMd = fs.readFileSync(path.join(PROJECT_DIR, 'antes', 'guias', 'onboarding-clientes.md'), 'utf8');
  const newMd = fs.readFileSync(path.join(PROJECT_DIR, 'despues', 'guias', 'onboarding-clientes.md'), 'utf8');
  const blocks = MarkdownVisualDiff.diffMarkdownBlocks(oldMd, newMd);

  const idxFase4 = blocks.findIndex((b) => b.excerpt.includes('Fase 4:'));
  const idxPildoras = blocks.findIndex((b) => b.excerpt.includes('píldoras formativas'));
  const idxFase5 = blocks.findIndex((b) => b.excerpt.includes('Fase 5:'));
  const idxLastList = blocks.findLastIndex((b) => b.type === 'list');

  assert.ok(idxFase4 !== -1 && idxPildoras !== -1 && idxFase5 !== -1 && idxLastList !== -1);
  assert.ok(idxFase4 < idxPildoras, 'Fase 4 debe ir antes del párrafo de píldoras');
  assert.ok(idxPildoras < idxFase5, 'El párrafo de Fase 4 debe ir antes de Fase 5');
  assert.ok(idxFase5 < idxLastList, 'Fase 5 debe ir antes de su lista de cierre (sin cortes)');
  assert.equal(blocks[idxLastList].status, 'modified');

  const vHunks = MarkdownVisualDiff.buildVisualHunks(blocks, 1);
  assert.ok(vHunks.some((h) => h.type === 'collapsed' && h.count >= 2), 'buildVisualHunks debe colapsar bloques sin cambios');
});

test('DiffEngine: buildSplitHunks colapsa contexto en Lado a lado conservando todas las filas', () => {
  const linesA = Array.from({ length: 24 }, (_, i) => `Fila estable ${i + 1}`);
  const linesB = linesA.slice();
  linesB[12] = 'Fila modificada 13';
  const ops = DiffEngine.annotateWordDiffs(DiffEngine.diffLines(linesA.join('\n'), linesB.join('\n')));
  const splitRows = DiffEngine.buildSplitRows(ops);
  const splitHunks = DiffEngine.buildSplitHunks(splitRows, 3);

  assert.ok(splitHunks.some((h) => h.type === 'collapsed' && h.count > 0));
  const reconstructedCount = splitHunks.reduce((acc, it) => acc + (it.type === 'row' ? 1 : it.rows.length), 0);
  assert.equal(reconstructedCount, splitRows.length);
});

test('FolderLoader: readFeedbackFromDirectoryHandle lee solo feedback/*.json sin alterar dirty', async () => {
  const mockFeedbackFile = (text) => ({
    kind: 'file',
    async getFile() {
      return { size: text.length, async text() { return text; } };
    }
  });
  const json1 = JSON.stringify({
    schemaVersion: '1.0',
    reviewer: 'Elena',
    comments: [{ id: 'c_elena_1', file: 'tarifas-2026.md', category: 'approval', author: 'Elena', text: 'Todo correcto', updatedAt: '2026-12-14T19:00:00Z' }]
  });
  const mockRoot = {
    async *entries() {
      yield ['antes', { kind: 'directory', async *entries() { yield ['a.md', mockFeedbackFile('# old')]; } }];
      yield ['feedback', { kind: 'directory', async *entries() { yield ['feedback_elena.json', mockFeedbackFile(json1)]; yield ['leeme.txt', mockFeedbackFile('ignore')]; } }];
    }
  };

  const entries = await FolderLoader.readFeedbackFromDirectoryHandle(mockRoot);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].filename, 'feedback_elena.json');

  const mgr = FeedbackManager.createManager({ initialAuthor: 'Ana' });
  mgr.addComment({ file: 'politica-vacaciones.md', scope: 'file', category: 'suggestion', text: 'Local sin guardar' });
  assert.equal(mgr.isDirty(), true);

  const res = mgr.importFeedbackPayloads(entries.map((e) => ({ filename: e.filename, data: e.rawText })));
  assert.equal(res.addedComments, 1);
  assert.equal(mgr.getComments().length, 2);
  assert.equal(mgr.isDirty(), true);
});

test('DiffEngine: invariante de reconstrucción exacta con Patience + mergeBlankBridgeOps', () => {
  const cases = [
    [
      fs.readFileSync(path.join(PROJECT_DIR, 'antes', 'guias', 'onboarding-clientes.md'), 'utf8'),
      fs.readFileSync(path.join(PROJECT_DIR, 'despues', 'guias', 'onboarding-clientes.md'), 'utf8')
    ],
    [
      fs.readFileSync(path.join(PROJECT_DIR, 'antes', 'politica-vacaciones.md'), 'utf8'),
      fs.readFileSync(path.join(PROJECT_DIR, 'despues', 'politica-vacaciones.md'), 'utf8')
    ],
    [
      '# Título\n\nPárrafo A uno.\n\nPárrafo B dos.\n\nCierre común.',
      '# Título\n\nPárrafo X nuevo.\n\nPárrafo Y nuevo.\n\nCierre común.'
    ]
  ];

  for (const [oldRaw, newRaw] of cases) {
    const ops = DiffEngine.diffLines(oldRaw, newRaw);
    const oldRecon = ops.filter((o) => o.type !== 'insert').map((o) => o.text);
    const newRecon = ops.filter((o) => o.type !== 'delete').map((o) => o.text);

    const expectedOld = DiffEngine.normalizeLineEndings(oldRaw).replace(/\n$/, '').split('\n');
    const expectedNew = DiffEngine.normalizeLineEndings(newRaw).replace(/\n$/, '').split('\n');
    assert.deepEqual(toHost(oldRecon), expectedOld);
    assert.deepEqual(toHost(newRecon), expectedNew);

    // Check monotonic line numbers
    let prevOld = 0;
    let prevNew = 0;
    for (const op of ops) {
      if (op.oldLine != null) {
        assert.equal(op.oldLine, prevOld + 1);
        prevOld = op.oldLine;
      }
      if (op.newLine != null) {
        assert.equal(op.newLine, prevNew + 1);
        prevNew = op.newLine;
      }
    }
  }
});

test('DiffEngine: alineación lado a lado en onboarding-clientes.md (Fase 4 nueva en verde puro y Fase 5 alineada)', () => {
  const oldMd = fs.readFileSync(path.join(PROJECT_DIR, 'antes', 'guias', 'onboarding-clientes.md'), 'utf8');
  const newMd = fs.readFileSync(path.join(PROJECT_DIR, 'despues', 'guias', 'onboarding-clientes.md'), 'utf8');
  const ops = DiffEngine.annotateWordDiffs(DiffEngine.diffLines(oldMd, newMd));
  const split = DiffEngine.buildSplitRows(ops);

  const fase4NewRow = split.find((r) => r.right && r.right.text.includes('## Fase 4: Formación rápida'));
  assert.ok(fase4NewRow, 'Debe existir la fila de Fase 4 nueva');
  assert.equal(fase4NewRow.left, null, 'Fase 4 nueva debe mostrarse como inserción pura (izquierda vacía)');

  const fase5Row = split.find((r) => r.right && r.right.text.includes('## Fase 5: Validación'));
  assert.ok(fase5Row && fase5Row.left, 'Fase 5 debe alinearse lado a lado con antigua Fase 4');
  assert.ok(fase5Row.left.text.includes('## Fase 4: Validación'));

  // Blank lines L33 and L35/L39 must remain equal (not red/green) and exact counts +11 -6
  const l33 = ops.find((o) => o.oldLine === 33 && o.newLine === 33);
  const l35 = ops.find((o) => o.oldLine === 35 && o.newLine === 39);
  assert.equal(l33 && l33.type, 'equal');
  assert.equal(l35 && l35.type, 'equal');
  assert.equal(ops.filter((o) => o.type === 'insert').length, 11);
  assert.equal(ops.filter((o) => o.type === 'delete').length, 6);
});

test('DiffEngine y MarkdownVisualDiff: párrafos enteros añadidos/quitados/reescritos (<40% similitud) sin sopa de palabras', () => {
  const oldMd = [
    '# Manual',
    '',
    'Este párrafo describe el procedimiento manual heredado con formularios impresos en recepción.',
    '',
    'Conclusión final del documento.'
  ].join('\n');
  const newMd = [
    '# Manual',
    '',
    'Ahora toda la gestión comercial se tramita digitalmente desde el portal CRM corporativo sin papeles.',
    '',
    'Segundo bloque completamente adicional sobre auditoría trimestral.',
    '',
    'Conclusión final del documento.'
  ].join('\n');

  const ops = DiffEngine.annotateWordDiffs(DiffEngine.diffLines(oldMd, newMd));
  const delOp = ops.find((o) => o.type === 'delete' && o.text.includes('formularios impresos'));
  assert.ok(delOp, 'Debe existir la línea eliminada');
  assert.equal(delOp.wordParts, undefined, 'Párrafos totalmente reescritos no deben mezclarse con wordParts');

  const split = DiffEngine.buildSplitRows(ops);
  const splitDel = split.find((r) => r.left && r.left.text.includes('formularios impresos'));
  assert.equal(splitDel.right, null, 'Párrafo totalmente distinto debe aparecer separado, no emparejado con otro');

  const blocks = MarkdownVisualDiff.diffMarkdownBlocks(oldMd, newMd);
  assert.equal(blocks[0].type, 'heading');
  assert.equal(blocks[blocks.length - 1].type, 'paragraph');
  assert.ok(blocks[blocks.length - 1].excerpt.includes('Conclusión final'));
});

test('UI: comentarios en líneas en blanco / lado before en equal y .diff-box sin recorte overflow', () => {
  assert.ok(!rawHtml.includes('pair.left && pair.left.type !== \'equal\' ? commentsForLine'), 'Split no debe ocultar comentarios en lado before de líneas equal');
  assert.ok(rawHtml.includes('commentsForUnifiedOp'), 'Unificado debe recoger comentarios de before y after en líneas equal');
  assert.ok(rawHtml.includes('mapCommentsToBlocks'), 'Visual Markdown debe reasignar comentarios en líneas en blanco al bloque más cercano');
  assert.ok(/\.diff-box\s*\{[^}]*overflow:\s*visible/i.test(rawHtml), '.diff-box debe usar overflow: visible');
  assert.ok(rawHtml.includes('id="btn-expand-all-comments"') && rawHtml.includes('id="btn-collapse-all-comments"'), 'Debe incluir botones de expandir y contraer todos los comentarios');
  assert.ok(rawHtml.includes('expandAllCommentsForActiveFile') && rawHtml.includes('collapseAllCommentsForActiveFile'), 'Debe definir las funciones de expandir y contraer comentarios');
  assert.ok(rawHtml.includes('id="btn-content-search"') && rawHtml.includes('id="btn-status-summary"'), 'Debe incluir botones de búsqueda global y resumen semáforo');
  assert.ok(rawHtml.includes('id="btn-filter-my-comments"'), 'Debe incluir filtro rápido Mis comentarios');
  assert.ok(rawHtml.includes('data-filter="has_comments"') && rawHtml.includes('data-filter="has_blockers"'), 'Debe incluir chips Con comentarios y Bloqueantes');
});

test('FolderLoader.searchContent: búsqueda global insensible a tildes/mayúsculas y filtro changedOnly', () => {
  const walk = (d, p) => {
    const out = [];
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      const r = p ? `${p}/${e.name}` : e.name;
      if (e.isDirectory()) out.push(...walk(f, r));
      else if (e.isFile()) out.push({ relativePath: r, text: fs.readFileSync(f, 'utf8') });
    }
    return out;
  };
  const bundle = FolderLoader.classifyBundleEntries([
    ...walk(path.join(PROJECT_DIR, 'antes'), 'antes'),
    ...walk(path.join(PROJECT_DIR, 'despues'), 'despues')
  ]);
  const cmp = FolderLoader.computeComparison(bundle.beforeMap, bundle.afterMap, { includeNonMd: false });

  // "rgpd" appears only in modified line of onboarding-clientes.md
  const resRgpd = FolderLoader.searchContent(cmp.files, 'rgpd', { changedOnly: true });
  assert.equal(resRgpd.totalFilesMatched, 1);
  assert.equal(resRgpd.groups[0].path, 'guias/onboarding-clientes.md');
  assert.equal(resRgpd.totalChangedMatches, 1);

  // "72 horas" appears in both politica-vacaciones.md (deleted) and onboarding-clientes.md (inserted)
  const res72 = FolderLoader.searchContent(cmp.files, '72 horas', { changedOnly: true });
  assert.equal(res72.totalFilesMatched, 2);

  // "tarifa" (accent/case insensitive) finds unchanged tarifas-2026.md when changedOnly: false, and 0 when changedOnly: true
  const resTarifaAll = FolderLoader.searchContent(cmp.files, 'TARIFAS', { changedOnly: false });
  assert.ok(resTarifaAll.groups.some((g) => g.path === 'tarifas-2026.md'));
  const resTarifaChg = FolderLoader.searchContent(cmp.files, 'TARIFAS', { changedOnly: true });
  assert.equal(resTarifaChg.groups.some((g) => g.path === 'tarifas-2026.md'), false);
});

test('FeedbackManager: semáforo de resumen, revisores por archivo y exportación CSV / Acta Markdown', () => {
  const mgr = FeedbackManager.createManager({ initialAuthor: 'Ana Gómez' });
  const mariaJson = fs.readFileSync(path.join(PROJECT_DIR, 'feedback', 'feedback_maria_lopez_2026-12-14.json'), 'utf8');
  const carlosJson = fs.readFileSync(path.join(PROJECT_DIR, 'feedback', 'feedback_carlos_ruiz_2026-12-14.json'), 'utf8');
  mgr.importFeedbackPayloads([
    { filename: 'maria.json', data: mariaJson },
    { filename: 'carlos.json', data: carlosJson }
  ]);
  mgr.toggleReviewed('politica-vacaciones.md', true);

  const files = [
    { path: 'politica-vacaciones.md', status: 'modified', additions: 14, deletions: 14 },
    { path: 'guias/onboarding-clientes.md', status: 'modified', additions: 11, deletions: 6 },
    { path: 'tarifas-2026.md', status: 'unchanged', additions: 0, deletions: 0 }
  ];

  const summary = mgr.buildStatusSummary(files, { title: 'Comité Q1' });
  assert.equal(summary.totals.totalFiles, 3);
  assert.equal(summary.totals.blockerFiles, 1);
  assert.equal(summary.totals.questionFiles, 1);
  assert.equal(summary.totals.readyFiles, 1);

  const pvRow = summary.rows.find((r) => r.path === 'politica-vacaciones.md');
  assert.equal(pvRow.semaphore.key, 'blocker');
  assert.deepEqual(toHost(pvRow.reviewers), ['Ana Gómez', 'María López']);

  const obRow = summary.rows.find((r) => r.path === 'guias/onboarding-clientes.md');
  assert.equal(obRow.semaphore.key, 'question');
  assert.deepEqual(toHost(obRow.reviewers), ['Carlos Ruiz']);

  const csv = FeedbackManager.exportStatusSummaryCsv(summary);
  assert.ok(csv.startsWith('\uFEFF'), 'CSV debe llevar BOM UTF-8 para Excel');
  assert.ok(csv.includes(';'), 'CSV debe usar punto y coma como separador');
  assert.ok(csv.includes('politica-vacaciones.md'));

  const md = FeedbackManager.exportStatusSummaryMarkdown(summary, mgr.getComments(), mgr.isCommentResolved);
  assert.ok(md.includes('# Acta de Revisión Documental'));
  assert.ok(md.includes('🔴 Bloqueante'));
  assert.ok(md.includes('Puntos críticos abiertos'));
});

test('CommentRelocator: reubicación multi-ronda y rotación v2 -> v3 (exacto, desplazado, fuzzy, proyectado, sección y outdated)', () => {
  const { CommentRelocator } = api;

  const v2 = [
    '# Manual Operativo',
    '',
    '## 1. Introducción',
    'El plazo estándar de respuesta es de 48 horas.',
    '',
    '## 2. Facturación',
    'Las facturas se emiten el día 5 de cada mes.',
    'Las devoluciones se tramitan mediante formulario físico en oficina.',
    '',
    '## 3. Cierre legado',
    'Esta sección desaparecerá por completo.'
  ].join('\n');

  // Capture anchors on v2 (as in Ronda 1 where v2 was in despues/)
  const fileR1 = { oldText: '', newText: v2, ops: DiffEngine.diffLines('', v2) };
  const anchorIntro = CommentRelocator.captureAnchor(fileR1, 'after', 4);
  const anchorFact = CommentRelocator.captureAnchor(fileR1, 'after', 7);
  const anchorRewritten = CommentRelocator.captureAnchor(fileR1, 'after', 8);
  const anchorGone = CommentRelocator.captureAnchor(fileR1, 'after', 11);

  // Rotate versions for Ronda 2: v2 becomes antes/, v3 becomes despues/
  const v3 = [
    '# Manual Operativo',
    '',
    '## 0. Alcance nuevo',
    'Este bloque añadido desplaza todo 3 líneas hacia abajo.',
    '',
    '## 1. Introducción',
    'El plazo estándar de respuesta es de 48 horas.',
    '',
    '## 2. Facturación',
    'Las facturas electrónicas se emiten el día 5 de cada mes.',
    'Todo reembolso se gestionará exclusivamente desde el portal de clientes web.'
  ].join('\n');

  const cmp = FolderLoader.computeComparison({ 'manual.md': v2 }, { 'manual.md': v3 });
  const fileR2 = cmp.files[0];

  // 1) Exact displaced (L4 -> L7)
  const rIntro = CommentRelocator.relocateCommentForFile({ id: 'c1', scope: 'line', side: 'after', lineNumber: 4, excerpt: anchorIntro.exactText, anchor: anchorIntro }, fileR2);
  assert.equal(rIntro.side, 'after');
  assert.equal(rIntro.lineNumber, 7);
  assert.equal(rIntro.status, 'relocated');

  // 2) Fuzzy edited in v3 (L7 -> L10)
  const rFact = CommentRelocator.relocateCommentForFile({ id: 'c2', scope: 'line', side: 'after', lineNumber: 7, excerpt: anchorFact.exactText, anchor: anchorFact }, fileR2);
  assert.equal(rFact.side, 'after');
  assert.equal(rFact.lineNumber, 10);
  assert.equal(rFact.status, 'fuzzy');

  // 3) Completely rewritten in v3 (<50% similarity), projected from v2 in antes/ through diff ops to L11!
  const rRewritten = CommentRelocator.relocateCommentForFile({ id: 'c3', scope: 'line', side: 'after', lineNumber: 8, excerpt: anchorRewritten.exactText, anchor: anchorRewritten }, fileR2);
  assert.equal(rRewritten.side, 'after');
  assert.equal(rRewritten.lineNumber, 11);
  assert.equal(rRewritten.status, 'projected');

  // 4) Section & line deleted in v3 (still visible on deleted side of antes/) -> on_deleted
  const rDeleted = CommentRelocator.relocateCommentForFile({ id: 'c4', scope: 'line', side: 'after', lineNumber: 11, excerpt: anchorGone.exactText, anchor: anchorGone }, fileR2);
  assert.equal(rDeleted.status, 'on_deleted');
  assert.equal(rDeleted.side, 'before');
  assert.equal(rDeleted.lineNumber, 11);

  // 5) Outdated when section & line are gone from both antes/ and despues/ (e.g. Ronda 3: v3 -> v4)
  const cmpR3 = FolderLoader.computeComparison({ 'manual.md': v3 }, { 'manual.md': v3 });
  const rOutdated = CommentRelocator.relocateCommentForFile({ id: 'c4b', scope: 'line', side: 'after', lineNumber: 11, excerpt: anchorGone.exactText, anchor: anchorGone }, cmpR3.files[0]);
  assert.equal(rOutdated.status, 'outdated');
  assert.equal(rOutdated.lineNumber, null);

  // 6) Section fallback when paragraph removed from both versions but heading still exists
  const anchorSub = { lineNumber: 8, side: 'after', exactText: 'Párrafo completamente distinto que ya no está ni en v2.', contextBefore: '', contextAfter: '', sectionHeading: '## 2. Facturación' };
  const rSec = CommentRelocator.relocateCommentForFile({ id: 'c5', scope: 'line', side: 'after', lineNumber: 8, excerpt: anchorSub.exactText, anchor: anchorSub }, fileR2);
  assert.equal(rSec.status, 'section_fallback');
  assert.equal(rSec.lineNumber, 9);
});

test('FeedbackManager v1.1: hilos de respuestas (parentId), resoluciones multi-usuario, semáforo y tombstones', () => {
  // Reviewer 1 (María) creates a blocker
  const mariaMgr = FeedbackManager.createManager({ initialAuthor: 'María López' });
  const blocker = mariaMgr.addComment({
    file: 'politica-vacaciones.md',
    scope: 'line',
    side: 'after',
    lineNumber: 17,
    excerpt: '| Colectivo |',
    category: 'blocker',
    text: 'Falta Soporte Técnico'
  });
  const toDelete = mariaMgr.addComment({
    file: 'politica-vacaciones.md',
    scope: 'file',
    category: 'suggestion',
    text: 'Borrar luego'
  });
  const mariaOldJson = JSON.stringify(mariaMgr.exportFeedbackJson({ onlyCurrentAuthor: true, totalFiles: 2 }));

  // María deletes the second comment and saves new file (with tombstone)
  mariaMgr.deleteComment(toDelete.id);
  const mariaNewJson = JSON.stringify(mariaMgr.exportFeedbackJson({ onlyCurrentAuthor: true, totalFiles: 2 }));

  // Reviewer 2 (Raúl) imports María's comment, replies, and marks it resolved in his own JSON
  const raulMgr = FeedbackManager.createManager({ initialAuthor: 'Raúl Hernández' });
  raulMgr.importFeedbackPayloads([{ filename: 'feedback_maria_lopez.json', data: mariaNewJson }]);
  const reply = raulMgr.addReply(blocker.id, { text: 'En la próxima edición añadiremos la fila de Soporte Técnico.' });
  assert.ok(reply && reply.parentId === blocker.id);
  raulMgr.setCommentResolution(blocker.id, 'resolved', 'Aplicado en v3');

  const raulJson = JSON.stringify(raulMgr.exportFeedbackJson({ onlyCurrentAuthor: true, totalFiles: 2 }));
  const parsedRaul = JSON.parse(raulJson);
  assert.equal(parsedRaul.comments.length, 1, 'Solo exporta la respuesta de Raúl');
  assert.ok(parsedRaul.resolutions[blocker.id], 'Exporta la resolución de Raúl');

  // Coordinator merges María old dated JSON + María new JSON + Raúl JSON
  const coord = FeedbackManager.createManager({ initialAuthor: 'Coordinador' });
  coord.importFeedbackPayloads([
    { filename: 'feedback_maria_lopez_2026-12-13.json', data: mariaOldJson },
    { filename: 'feedback_maria_lopez.json', data: mariaNewJson },
    { filename: 'feedback_raul_hernandez.json', data: raulJson }
  ]);

  // Tombstone prevented deleted comment from resurrecting!
  assert.equal(coord.getComments({ onlyRoot: true }).length, 1);
  assert.equal(coord.getReplies(blocker.id).length, 1);
  assert.equal(coord.isCommentResolved(blocker.id), true);

  // Traffic light switches to 🟢 Listo because the blocker is resolved!
  const summary = coord.buildStatusSummary([{ path: 'politica-vacaciones.md', status: 'modified', additions: 5, deletions: 2 }]);
  assert.equal(summary.totals.blockerFiles, 0);
  assert.equal(summary.totals.readyFiles, 1);
  assert.equal(summary.rows[0].counts.resolved, 1);
});

test('AutoRefreshController: normalización, persistencia y valores por defecto (30 s)', () => {
  assert.equal(AutoRefreshController.DEFAULT_INTERVAL_SEC, 30);
  assert.equal(AutoRefreshController.normalizeIntervalSec(undefined), 30);
  assert.equal(AutoRefreshController.normalizeIntervalSec(''), 30);
  assert.equal(AutoRefreshController.normalizeIntervalSec('abc'), 30);
  assert.equal(AutoRefreshController.normalizeIntervalSec(-10), 30);
  assert.equal(AutoRefreshController.normalizeIntervalSec(0), 30);
  assert.equal(AutoRefreshController.normalizeIntervalSec(2), 5);
  assert.equal(AutoRefreshController.normalizeIntervalSec(45.6), 46);
  assert.equal(AutoRefreshController.normalizeIntervalSec(9999), 3600);

  const storage = createMemoryStorage();
  const initial = AutoRefreshController.loadConfig(storage);
  assert.equal(initial.enabled, true);
  assert.equal(initial.intervalSec, 30);

  AutoRefreshController.saveConfig(storage, { enabled: false, intervalSec: 2 });
  const reloaded = AutoRefreshController.loadConfig(storage);
  assert.equal(reloaded.enabled, false);
  assert.equal(reloaded.intervalSec, 5);
});

test('AutoRefreshController: ciclo de vida del temporizador, edición de intervalo, pausa y no-solapamiento', async () => {
  const storage = createMemoryStorage();
  let nextId = 1;
  const timers = new Map();
  let ticks = 0;
  let canRunFlag = false;
  let resolvePending = null;
  let stateChanges = 0;

  const ctrl = AutoRefreshController.create({
    storage,
    canRun: () => canRunFlag,
    onStateChange: () => { stateChanges++; },
    setIntervalFn: (fn, ms) => {
      const id = nextId++;
      timers.set(id, { fn, ms });
      return id;
    },
    clearIntervalFn: (id) => {
      timers.delete(id);
    },
    onTick: () => {
      ticks++;
      if (resolvePending) return resolvePending;
      return Promise.resolve('ok');
    }
  });

  // No debe arrancar si canRun() es false
  let st = ctrl.sync();
  assert.equal(st.running, false);
  assert.equal(st.available, false);
  assert.equal(timers.size, 0);

  // Al estar disponible, arranca con 30 s (30000 ms)
  canRunFlag = true;
  st = ctrl.sync();
  assert.equal(st.running, true);
  assert.equal(st.available, true);
  assert.equal(st.intervalSec, 30);
  assert.equal(timers.size, 1);
  const firstTimer = [...timers.values()][0];
  assert.equal(firstTimer.ms, 30000);

  // Editar intervalo reinicia el timer con el nuevo tiempo (15000 ms)
  const appliedSec = ctrl.setIntervalSec(15);
  assert.equal(appliedSec, 15);
  assert.equal(timers.size, 1);
  const secondTimer = [...timers.values()][0];
  assert.equal(secondTimer.ms, 15000);

  // Evitar solapamiento cuando una lectura sigue en curso (inFlight)
  let manualResolve;
  resolvePending = new Promise((r) => { manualResolve = r; });
  const p1 = ctrl.triggerNow();
  assert.equal(ctrl.getState().inFlight, true);
  const p2 = ctrl.triggerNow();
  assert.equal(ticks, 1, 'No debe lanzar otro tick mientras inFlight sea true');
  manualResolve('done');
  await Promise.all([p1, p2]);
  resolvePending = null;
  assert.equal(ctrl.getState().inFlight, false);

  // Pausar detiene el timer sin cambiar enabled; reanudar lo vuelve a arrancar y refresca
  ctrl.setPaused(true);
  assert.equal(ctrl.getState().running, false);
  assert.equal(ctrl.getState().enabled, true);
  assert.equal(timers.size, 0);

  ctrl.setPaused(false);
  assert.equal(ctrl.getState().running, true);
  assert.equal(timers.size, 1);
  assert.equal(ticks, 2, 'Reanudar tras pausa debe disparar un refresco inmediato');

  // Desactivar limpia el timer y persiste en storage
  ctrl.setEnabled(false);
  assert.equal(ctrl.getState().enabled, false);
  assert.equal(ctrl.getState().running, false);
  assert.equal(timers.size, 0);
  assert.equal(AutoRefreshController.loadConfig(storage).enabled, false);
  assert.ok(stateChanges > 0);
});

test('FeedbackManager.importFeedbackPayloads: reporta hasChanges, resoluciones, revisiones y eliminaciones', () => {
  const mgr = FeedbackManager.createManager({ initialAuthor: 'Ana' });
  const c1 = {
    id: 'c-auto-1',
    file: 'doc.md',
    scope: 'file',
    category: 'suggestion',
    author: 'Carlos',
    text: 'Revisar título',
    createdAt: '2026-12-14T10:00:00.000Z',
    updatedAt: '2026-12-14T10:00:00.000Z'
  };
  const payload1 = JSON.stringify({
    schemaVersion: '1.1',
    reviewer: 'Carlos',
    comments: [c1],
    resolutions: {},
    reviewedPaths: ['doc.md'],
    deletedIds: []
  });

  const res1 = mgr.importFeedbackPayloads([{ filename: 'feedback_carlos.json', data: payload1 }]);
  assert.equal(res1.addedComments, 1);
  assert.equal(res1.updatedReviews, 1);
  assert.equal(res1.hasChanges, true);

  // Re-importar exactamente lo mismo debe devolver hasChanges: false
  const resSame = mgr.importFeedbackPayloads([{ filename: 'feedback_carlos.json', data: payload1 }]);
  assert.equal(resSame.addedComments, 0);
  assert.equal(resSame.updatedComments, 0);
  assert.equal(resSame.updatedResolutions, 0);
  assert.equal(resSame.removedComments, 0);
  assert.equal(resSame.updatedReviews, 0);
  assert.equal(resSame.hasChanges, false);

  // Nueva resolución + comentario borrado por tombstone => hasChanges: true
  const payload2 = JSON.stringify({
    schemaVersion: '1.1',
    reviewer: 'Carlos',
    comments: [],
    resolutions: {
      'c-auto-1': { status: 'resolved', by: 'Carlos', at: '2026-12-14T10:05:00.000Z', note: 'Hecho' }
    },
    reviewedPaths: ['doc.md'],
    deletedIds: ['c-auto-1']
  });
  const res2 = mgr.importFeedbackPayloads([{ filename: 'feedback_carlos.json', data: payload2 }]);
  assert.equal(res2.updatedResolutions, 1);
  assert.equal(res2.removedComments, 1);
  assert.equal(res2.hasChanges, true);
});

test('Integración Ronda 2 real: despues/ vs despues_2/ con feedback/*.json reubica comentarios (fuzzy, relocated, projected, on_deleted)', () => {
  const { CommentRelocator } = api;

  function walkRel(dir, prefix) {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        out.push(...walkRel(full, rel));
      } else if (entry.isFile()) {
        if (FolderLoader.isImageFile(rel)) {
          out.push({ relativePath: rel, isAsset: true, dataUrl: 'data:image/png;base64,' + fs.readFileSync(full).toString('base64') });
        } else {
          out.push({ relativePath: rel, text: fs.readFileSync(full, 'utf8') });
        }
      }
    }
    return out;
  }

  // 1) classifyBundleEntries debe seguir ignorando despues_2/ en carga estándar de 1 clic
  const allEntries = [
    ...walkRel(path.join(PROJECT_DIR, 'antes'), 'antes'),
    ...walkRel(path.join(PROJECT_DIR, 'despues'), 'despues'),
    ...walkRel(path.join(PROJECT_DIR, 'despues_2'), 'despues_2'),
    ...walkRel(path.join(PROJECT_DIR, 'feedback'), 'feedback')
  ];
  const stdBundle = FolderLoader.classifyBundleEntries(allEntries);
  assert.equal(stdBundle.afterLabel, 'despues');
  assert.ok(!stdBundle.afterMap['politica-vacaciones.md'].includes('Edición v3'));

  // 2) Carga manual Ronda 2: ANTES = despues/, DESPUÉS = despues_2/
  const beforeEntries = walkRel(path.join(PROJECT_DIR, 'despues'), '');
  const afterEntries = walkRel(path.join(PROJECT_DIR, 'despues_2'), '');
  const beforeMap = Object.fromEntries(beforeEntries.filter((e) => FolderLoader.isSupportedTextFile(e.relativePath)).map((e) => [e.relativePath, e.text]));
  const afterMap = Object.fromEntries(afterEntries.filter((e) => FolderLoader.isSupportedTextFile(e.relativePath)).map((e) => [e.relativePath, e.text]));

  const cmpR2 = FolderLoader.computeComparison(beforeMap, afterMap, { includeNonMd: true });
  const byPath = Object.fromEntries(cmpR2.files.map((f) => [f.path, f]));

  const mgr = FeedbackManager.createManager({ initialAuthor: 'Coordinador' });
  mgr.importFeedbackPayloads(
    walkRel(path.join(PROJECT_DIR, 'feedback'), '').map((f) => ({ filename: f.relativePath, data: f.text }))
  );

  // politica-vacaciones.md: fuzzy, relocated, projected + hilo conservado
  const pvComments = toHost(mgr.getComments({ file: 'politica-vacaciones.md', onlyRoot: true }));
  const pvReloc = CommentRelocator.relocateCommentsForFile(pvComments, byPath['politica-vacaciones.md']);
  assert.equal(pvReloc['cmt_sample_maria_1'].status, 'fuzzy');
  assert.equal(pvReloc['cmt_sample_maria_2'].status, 'relocated');
  assert.equal(pvReloc['cmt_sample_carlos_2'].status, 'projected');
  assert.equal(mgr.getReplies('cmt_sample_maria_1').length, 1);

  // guias/onboarding-clientes.md: Fase 4 desplazada -> relocated
  const obComments = toHost(mgr.getComments({ file: 'guias/onboarding-clientes.md', onlyRoot: true }));
  const obReloc = CommentRelocator.relocateCommentsForFile(obComments, byPath['guias/onboarding-clientes.md']);
  assert.equal(obReloc['cmt_sample_carlos_1'].status, 'relocated');

  // tarifas-2026.md: nota de IVA eliminada y movida a otra sección -> on_deleted
  const tfComments = toHost(mgr.getComments({ file: 'tarifas-2026.md', onlyRoot: true }));
  const tfReloc = CommentRelocator.relocateCommentsForFile(tfComments, byPath['tarifas-2026.md']);
  assert.equal(tfReloc['cmt_sample_carlos_3'].status, 'on_deleted');
});

test('FeedbackManager v1.2: sugerencias (suggestion), anchor.quote, exportAiRevisionPack y FolderLoader ignora .github', () => {
  const { CommentRelocator } = api;

  // .github debe ser ignorado para no contaminar diffs si se abre la raíz del repo
  assert.equal(FolderLoader.isIgnoredPath('.github/skills/markdown-review-round/SKILL.md'), true);
  assert.equal(FolderLoader.isIgnoredPath('antes/politica.md'), false);

  const mgr = FeedbackManager.createManager({ initialAuthor: 'Elena Vance' });
  const fileObj = FolderLoader.computeComparison(
    { 'politica.md': '# Contrato\n\nLas bajas deben notificarse con 48 horas de antelación según norma.' },
    { 'politica.md': '# Contrato\n\nLas bajas deben notificarse con 48 horas de antelación según norma vigente.' }
  ).files[0];

  const anchor = CommentRelocator.captureAnchor(fileObj, 'after', 3, {
    exact: '48 horas de antelación',
    prefix: 'notificarse con ',
    suffix: ' según norma'
  });
  assert.equal(anchor.quote.exact, '48 horas de antelación');

  const c1 = mgr.addComment({
    file: 'politica.md',
    scope: 'block',
    side: 'after',
    lineNumber: 3,
    blockIndex: 1,
    excerpt: '48 horas de antelación',
    anchor,
    suggestion: {
      originalText: '48 horas de antelación',
      proposedText: '72 horas de antelación'
    },
    category: 'blocker',
    text: 'Ampliar plazo operativo'
  });
  mgr.addReply(c1.id, { author: 'Carlos', text: 'Conforme con ampliar a 72 horas.' });

  const cResolved = mgr.addComment({
    file: 'politica.md',
    scope: 'file',
    category: 'question',
    text: 'Duda ya resuelta'
  });
  mgr.setCommentResolution(cResolved.id, 'resolved', 'Cerrado');

  mgr.addComment({
    file: 'politica.md',
    scope: 'file',
    category: 'approval',
    text: 'Resto aprobado'
  });

  // Round-trip v1.2
  const exported = mgr.exportFeedbackJson({ onlyCurrentAuthor: false, totalFiles: 1 });
  assert.equal(exported.schemaVersion, '1.2');
  const mgr2 = FeedbackManager.createManager({ initialAuthor: 'Bot' });
  mgr2.importFeedbackPayloads([{ filename: 'feedback_elena.json', data: JSON.stringify(exported) }]);
  const reloadedC1 = mgr2.getComments().find((c) => c.id === c1.id);
  assert.equal(reloadedC1.suggestion.proposedText, '72 horas de antelación');
  assert.equal(reloadedC1.anchor.quote.exact, '48 horas de antelación');

  // AI export Markdown: solo pendientes, excluye aprobaciones por defecto, incluye protocolo, sugerencia e hilo
  const aiMd = mgr2.exportAiRevisionPack({ onlyOpen: true, includeApprovals: false, format: 'markdown', reportMeta: { title: 'Ronda Test' } });
  assert.ok(aiMd.includes('Protocolo para el Asistente IA'));
  assert.ok(aiMd.includes('[BLOQUEANTE]'));
  assert.ok(aiMd.includes('72 horas de antelación'));
  assert.ok(aiMd.includes('Conforme con ampliar a 72 horas.'));
  assert.ok(!aiMd.includes('Duda ya resuelta'));
  assert.ok(!aiMd.includes('Resto aprobado'));

  // AI export JSON
  const aiJson = JSON.parse(mgr2.exportAiRevisionPack({ onlyOpen: true, includeApprovals: true, format: 'json' }));
  assert.equal(aiJson.schemaVersion, '1.2');
  assert.equal(aiJson.totalThreads, 2);
  assert.equal(aiJson.files[0].threads[0].suggestion.proposedText, '72 horas de antelación');

  // Reubicación asistida por anchor.quote cuando el párrafo cambia de estructura y se divide en varias líneas
  const splitV3 = [
    '# Contrato',
    '',
    'Nueva cláusula introductoria para auditoría interna y cumplimiento normativo corporativo.',
    'Cualquier incidente operativo grave',
    'debe tramitarse con **48 horas de antelación** conforme al procedimiento aprobado para clientes estratégicos y auditorías externas de este ejercicio.',
    'Fin de cláusula.'
  ].join('\n');
  const splitFile = FolderLoader.computeComparison(
    { 'politica.md': fileObj.newText },
    { 'politica.md': splitV3 }
  ).files[0];
  const reloc = CommentRelocator.relocateCommentForFile(reloadedC1, splitFile);
  assert.equal(reloc.status, 'relocated');
  assert.equal(reloc.lineNumber, 5);
});

test('Imágenes en Visual Markdown: FolderLoader assets, rutas relativas, <img ...>, XSS, diff visual y Snapshot', () => {
  assert.equal(FolderLoader.isImageFile('img/diagrama.png'), true);
  assert.equal(FolderLoader.isImageFile('assets/logo.SVG'), true);
  assert.equal(FolderLoader.isImageFile('doc.md'), false);
  assert.equal(FolderLoader.isIgnoredPath('antes/img/diagrama.png'), false);

  const imgBefore = 'data:image/png;base64,AAAA_BEFORE';
  const imgAfter = 'data:image/png;base64,BBBB_AFTER';
  const sharedSvg = 'data:image/svg+xml;base64,CCCC_SHARED';

  const bundle = FolderLoader.classifyBundleEntries([
    { relativePath: 'antes/guias/manual.md', text: '# Manual\n\n![Arquitectura](../img/arq_v1.png)\n\n![Igual](img/estable.png)' },
    { relativePath: 'despues/guias/manual.md', text: '# Manual\n\n![Arquitectura](../img/arq_v2.png)\n\n![Igual](img/estable.png)' },
    { relativePath: 'antes/img/arq_v1.png', isAsset: true, dataUrl: imgBefore },
    { relativePath: 'despues/img/arq_v2.png', isAsset: true, dataUrl: imgAfter },
    { relativePath: 'antes/guias/img/estable.png', isAsset: true, dataUrl: imgBefore },
    { relativePath: 'despues/guias/img/estable.png', isAsset: true, dataUrl: imgAfter },
    { relativePath: 'assets/logo_corp.svg', isAsset: true, dataUrl: sharedSvg }
  ]);

  assert.equal(bundle.beforeAssets['img/arq_v1.png'], imgBefore);
  assert.equal(bundle.afterAssets['img/arq_v2.png'], imgAfter);
  assert.equal(bundle.sharedAssets['assets/logo_corp.svg'], sharedSvg);
  assert.equal(bundle.beforeMap['img/arq_v1.png'], undefined, 'Las imágenes no deben entrar en diffs de texto');

  const ctx = {
    docPath: 'guias/manual.md',
    beforeAssets: bundle.beforeAssets,
    afterAssets: bundle.afterAssets,
    sharedAssets: bundle.sharedAssets
  };

  // Resolución de rutas relativas, externas y seguridad XSS
  assert.equal(MarkdownVisualDiff.resolveImageSrc('../img/arq_v2.png', ctx).src, imgAfter);
  assert.equal(MarkdownVisualDiff.resolveImageSrc('../../assets/logo_corp.svg', ctx).src, sharedSvg);
  assert.equal(MarkdownVisualDiff.resolveImageSrc('https://example.com/foto.png', ctx).src, 'https://example.com/foto.png');
  assert.equal(MarkdownVisualDiff.resolveImageSrc('javascript:alert(1)', ctx).found, false);
  assert.equal(MarkdownVisualDiff.resolveImageSrc('data:text/html,<script>1</script>', ctx).found, false);

  // Renderizado inline: ![](), <img ...> seguro sin onerror, nombres con _ y placeholder si falta
  const htmlMd = MarkdownVisualDiff.renderInlineMarkdown('Logo: ![Logo](../../assets/logo_corp.svg "Marca")', ctx);
  assert.ok(htmlMd.includes('<img class="md-inline-img" src="' + sharedSvg + '" alt="Logo"'), 'Debe renderizar imagen resuelta');
  assert.ok(!htmlMd.includes('<em>'), 'Guiones bajos en ruta no deben interpretarse como cursiva');

  const htmlTag = MarkdownVisualDiff.renderInlineMarkdown('<img src="../img/arq_v2.png" alt="Arq" width="320" onerror="alert(1)">', ctx);
  assert.ok(htmlTag.includes('<img class="md-inline-img" src="' + imgAfter + '"') && htmlTag.includes('width="320"'));
  assert.ok(!htmlTag.includes('onerror') && !htmlTag.includes('alert(1)'));

  const htmlMissing = MarkdownVisualDiff.renderInlineMarkdown('![Falta](no_existe.png)', ctx);
  assert.ok(htmlMissing.includes('md-img-missing'));

  // Diff visual cuando cambia ruta (v1 -> v2) Y cuando cambia el binario con la misma ruta
  const blocks = MarkdownVisualDiff.diffMarkdownBlocks(
    bundle.beforeMap['guias/manual.md'],
    bundle.afterMap['guias/manual.md'],
    ctx
  );
  const pathChangedBlock = blocks.find((b) => b.excerpt.includes('arq_v2.png'));
  assert.equal(pathChangedBlock.status, 'modified');
  assert.ok(pathChangedBlock.html.includes('md-img-diff-grid'));
  assert.ok(pathChangedBlock.html.includes(imgBefore) && pathChangedBlock.html.includes(imgAfter));

  const binaryChangedBlock = blocks.find((b) => b.excerpt.includes('estable.png'));
  assert.equal(binaryChangedBlock.status, 'modified', 'Cambio binario bajo misma ruta debe marcarse modified');
  assert.ok(binaryChangedBlock.html.includes('md-img-diff-grid'));

  // Round-trip en SnapshotExporter conserva assets
  const snapHtml = SnapshotExporter.buildSnapshotHtml(rawHtml, {
    schemaVersion: '1.0',
    beforeLabel: 'antes',
    afterLabel: 'despues',
    beforeMap: toHost(bundle.beforeMap),
    afterMap: toHost(bundle.afterMap),
    beforeAssets: toHost(bundle.beforeAssets),
    afterAssets: toHost(bundle.afterAssets),
    sharedAssets: toHost(bundle.sharedAssets),
    feedback: null
  });
  const extractedSnap = SnapshotExporter.parseEmbeddedSnapshotFromHtml(snapHtml);
  assert.equal(extractedSnap.afterAssets['img/arq_v2.png'], imgAfter);
});

test('Seguridad CWE-1236: exportStatusSummaryCsv neutraliza fórmulas en rutas y nombres de revisores', () => {
  const mgr = FeedbackManager.createManager({ initialAuthor: 'Auditor' });
  const payloads = [
    {
      filename: 'malicious1.json',
      data: {
        schemaVersion: '1.2',
        reviewer: '=HYPERLINK("https://attacker.example","Open")',
        reviewedPaths: ['=evil.md'],
        comments: []
      }
    },
    {
      filename: 'malicious2.json',
      data: {
        schemaVersion: '1.2',
        reviewer: '+cmd|\'/C calc\'!A0',
        reviewedPaths: ['f2.md'],
        comments: []
      }
    },
    {
      filename: 'malicious3.json',
      data: {
        schemaVersion: '1.2',
        reviewer: '-2+3',
        reviewedPaths: ['f3.md'],
        comments: []
      }
    },
    {
      filename: 'malicious4.json',
      data: {
        schemaVersion: '1.2',
        reviewer: '@SUM(1,2)',
        reviewedPaths: ['f4.md'],
        comments: []
      }
    },
    {
      filename: 'malicious5.json',
      data: {
        schemaVersion: '1.2',
        reviewer: '\t=1+1',
        reviewedPaths: ['f5.md'],
        comments: []
      }
    },
    {
      filename: 'malicious6.json',
      data: {
        schemaVersion: '1.2',
        reviewer: ' =1+1',
        reviewedPaths: ['f6.md'],
        comments: []
      }
    }
  ];

  mgr.importFeedbackPayloads(payloads);
  const files = [
    { path: '=evil.md', status: 'modified', additions: 12, deletions: 3 },
    { path: 'f2.md', status: 'unchanged', additions: 0, deletions: 0 },
    { path: 'f3.md', status: 'unchanged', additions: 0, deletions: 0 },
    { path: 'f4.md', status: 'unchanged', additions: 0, deletions: 0 },
    { path: 'f5.md', status: 'unchanged', additions: 0, deletions: 0 },
    { path: 'f6.md', status: 'unchanged', additions: 0, deletions: 0 }
  ];
  const summary = mgr.buildStatusSummary(files, { title: 'Test CSV' });
  const csv = FeedbackManager.exportStatusSummaryCsv(summary);
  const lines = csv.replace(/^\uFEFF/, '').split('\r\n');
  assert.equal(lines.length, 7);

  const row1Cells = lines[1].split(';');
  assert.equal(row1Cells[1], '"\'=evil.md"');
  assert.equal(row1Cells[3], '"12"', 'Columnas numéricas deben seguir siendo numéricas sin comilla');
  assert.equal(row1Cells[4], '"3"');
  assert.equal(row1Cells[5], '"\'=HYPERLINK(""https://attacker.example"",""Open"")"');

  assert.equal(lines[2].split(';')[5], '"\'+cmd|\'/C calc\'!A0"');
  assert.equal(lines[3].split(';')[5], '"\'-2+3"');
  assert.equal(lines[4].split(';')[5], '"\'@SUM(1,2)"');
  assert.equal(lines[5].split(';')[5], '"\'=1+1"');
  assert.equal(lines[6].split(';')[5], '"\'=1+1"');

  // Verify leading tab/space/CR neutralization directly via exportStatusSummaryCsv
  const rawCsv = FeedbackManager.exportStatusSummaryCsv({
    rows: [
      {
        semaphore: { icon: '🟢', label: 'Listo' },
        path: '\t=1+1',
        status: 'unchanged',
        additions: 0,
        deletions: 0,
        reviewers: [' =2+2'],
        counts: { blocker: 0, question: 0, suggestion: 0, approval: 0, resolved: 0, total: 0 }
      }
    ]
  });
  const rawRow = rawCsv.replace(/^\uFEFF/, '').split('\r\n')[1].split(';');
  assert.equal(rawRow[1], '"\'\t=1+1"');
  assert.equal(rawRow[5], '"\' =2+2"');
});

test('Seguridad CWE-79: sanitizeUrl bloquea caracteres de control C0, esquemas peligrosos y //', () => {
  const blocked = [
    '\x01javascript:alert(1)',
    '\x1fjavascript:alert(1)',
    'java\tscript:alert(1)',
    'java\nscript:alert(1)',
    '\x08vbscript:msgbox(1)',
    'data:text/html,<script>alert(1)</script>',
    '//evil.example/payload',
    '\\\\evil.example\\share'
  ];
  for (const raw of blocked) {
    assert.equal(MarkdownVisualDiff.sanitizeUrl(raw), '#', `Debe bloquear: ${JSON.stringify(raw)}`);
  }

  const allowed = [
    ['https://example.com/a?x=1&y=2', 'https://example.com/a?x=1&amp;y=2'],
    ['mailto:a@b.com', 'mailto:a@b.com'],
    ['#sec', '#sec'],
    ['./doc.md', './doc.md'],
    ['../doc.md', '../doc.md'],
    ['/docs/a.md', '/docs/a.md'],
    ['guias/doc.md#s:1', 'guias/doc.md#s:1']
  ];
  for (const [raw, expected] of allowed) {
    assert.equal(MarkdownVisualDiff.sanitizeUrl(raw), expected, `Debe permitir: ${raw}`);
  }

  const rendered = MarkdownVisualDiff.renderInlineMarkdown('[Click](\x01javascript:alert(1)) y [Ok](https://example.com)');
  assert.ok(!rendered.toLowerCase().includes('javascript:'));
  assert.ok(rendered.includes('href="#"'));
  assert.ok(rendered.includes('href="https://example.com"'));
});

test('Seguridad CWE-400: Myers lineal completa entradas divergentes grandes sin agotar memoria e invariante exacto', () => {
  function verifyDiffLinesReconstruction(aText, bText, ops) {
    const aLines = aText === '' ? [] : aText.split('\n');
    const bLines = bText === '' ? [] : bText.split('\n');
    const recA = [];
    const recB = [];
    for (const op of ops) {
      if (op.type === 'equal') {
        recA.push(op.text);
        recB.push(op.text);
      } else if (op.type === 'delete') {
        recA.push(op.text);
      } else if (op.type === 'insert') {
        recB.push(op.text);
      }
    }
    assert.deepEqual(recA, aLines);
    assert.deepEqual(recB, bLines);
  }

  function verifyRawReconstruction(aArr, bArr, ops) {
    const recA = [];
    const recB = [];
    for (const op of ops) {
      if (op.type === 'equal') {
        assert.equal(aArr[op.aIndex], bArr[op.bIndex]);
        recA.push(aArr[op.aIndex]);
        recB.push(bArr[op.bIndex]);
      } else if (op.type === 'delete') {
        recA.push(aArr[op.aIndex]);
      } else if (op.type === 'insert') {
        recB.push(bArr[op.bIndex]);
      }
    }
    assert.deepEqual(recA, aArr);
    assert.deepEqual(recB, bArr);
  }

  // Edge cases & small/medium sequences
  const pairs = [
    ['x', 'y'],
    ['x', 'y\nz'],
    ['x\ny', 'z'],
    ['a\nb\nc\nd\ne', 'b\nx\nd\ny'],
    ['1\n2\n3\n4\n5\n6', '6\n5\n4\n3\n2\n1']
  ];
  for (const [a, b] of pairs) {
    verifyDiffLinesReconstruction(a, b, DiffEngine.diffLines(a, b));
    const aArr = a.split('\n');
    const bArr = b.split('\n');
    verifyRawReconstruction(aArr, bArr, DiffEngine._myersRaw(aArr, bArr, (x, y) => x === y));
  }

  // Adversarial 4,000 vs 4,000 completely divergent lines
  const bigA = Array.from({ length: 4000 }, (_, i) => `LINE_A_${i}`).join('\n');
  const bigB = Array.from({ length: 4000 }, (_, i) => `LINE_B_${i}`).join('\n');
  const t0 = Date.now();
  const lineOps = DiffEngine.diffLines(bigA, bigB);
  const lineMs = Date.now() - t0;
  assert.ok(lineMs < 250, `diffLines divergente 4000x4000 tardó ${lineMs}ms`);
  verifyDiffLinesReconstruction(bigA, bigB, lineOps);

  // Adversarial 4,000 vs 4,000 completely divergent word tokens
  const wordsA = Array.from({ length: 4000 }, (_, i) => `wa${i}`).join(' ');
  const wordsB = Array.from({ length: 4000 }, (_, i) => `wb${i}`).join(' ');
  const t1 = Date.now();
  const wd = DiffEngine.wordDiff(wordsA, wordsB);
  const wordMs = Date.now() - t1;
  assert.ok(wordMs < 250, `wordDiff divergente 4000x4000 tardó ${wordMs}ms`);
  assert.equal(wd.oldParts.map((p) => p.text).join(''), wordsA);
  assert.equal(wd.newParts.map((p) => p.text).join(''), wordsB);
});

test('Fase 1: computeScopeKey y aislamiento de borradores con setStorageKey', () => {
  const keyA1 = FeedbackManager.computeScopeKey('ProyectoA', { 'a.md': '1' }, { 'a.md': '2' });
  const keyA2 = FeedbackManager.computeScopeKey('ProyectoA', { 'a.md': 'x' }, { 'a.md': 'y' });
  const keyB = FeedbackManager.computeScopeKey('ProyectoB', { 'a.md': '1' }, { 'a.md': '2' });
  assert.equal(keyA1, keyA2);
  assert.notEqual(keyA1, keyB);
  assert.ok(keyA1.startsWith('comparador_feedback_draft_v1_'));

  const storage = createMemoryStorage();
  const mgr = FeedbackManager.createManager({ initialAuthor: 'Ana', storage });
  mgr.setStorageKey(keyA1);
  mgr.addComment({ file: 'a.md', text: 'Nota en A' });

  mgr.setStorageKey(keyB);
  mgr.clearAll();
  mgr.addComment({ file: 'a.md', text: 'Nota en B' });

  assert.ok(storage.getItem(keyA1).includes('Nota en A'));
  assert.ok(!storage.getItem(keyA1).includes('Nota en B'));
  assert.ok(storage.getItem(keyB).includes('Nota en B'));
});

test('Fase 1: build sincronizado con src/, atajo Ctrl+S y lanzador macOS', async () => {
  const { buildHtml } = await import('../scripts/build.mjs');
  const built = buildHtml();
  const onDisk = fs.readFileSync(HTML_PATH, 'utf8').replace(/\r\n/g, '\n');
  assert.equal(onDisk, built);
  assert.ok(rawHtml.includes("e.key.toLowerCase() === 's'"));
  assert.ok(rawHtml.includes('Reintentar guardado en carpeta'));
  assert.ok(fs.existsSync(path.join(PROJECT_DIR, 'abrir_comparador.command')));
});

test('Fase 2: renderInlineWordDiff preserva formato inline y bloquea XSS', () => {
  const res = MarkdownVisualDiff.renderInlineWordDiff(
    'Enviar con **10 días** y [guía](https://a.com) más `token` <script>bad()</script>',
    'Enviar con **15 días** y [guía](https://a.com) más `token` <script>bad()</script>'
  );
  assert.ok(res.html.includes('<strong>'), 'Debe conservar negrita');
  assert.ok(res.html.includes('<code>token</code>'), 'Debe conservar código inline');
  assert.ok(res.html.includes('href="https://a.com"'), 'Debe conservar enlaces seguros');
  assert.ok(res.html.includes('<del class="md-del"><strong>10</strong></del>'));
  assert.ok(res.html.includes('<ins class="md-ins"><strong>15</strong></ins>'));
  assert.ok(!res.html.includes('<script>'), 'Debe escapar etiquetas script');

  const xssLink = MarkdownVisualDiff.renderInlineWordDiff('Ver [x](javascript:alert(1))', 'Ver [y](javascript:alert(1))');
  assert.ok(!xssLink.html.toLowerCase().includes('javascript:'));
});

test('Fase 2: frontmatter YAML, callouts GitHub, listas anidadas/multilínea y diff de código', () => {
  const oldMd = [
    '---',
    'title: Política v1',
    'owner: RRHH',
    '---',
    '',
    '> [!NOTE]',
    '> Plazo estándar de 10 días.',
    '',
    '- Nivel 1',
    '  continuación del nivel 1',
    '  - Nivel 2 antiguo',
    '',
    '```js',
    'const a = 1;',
    'const b = 2;',
    '```'
  ].join('\n');

  const newMd = [
    '---',
    'title: Política v2',
    'owner: RRHH',
    'status: aprobado',
    '---',
    '',
    '> [!NOTE]',
    '> Plazo estándar de 15 días.',
    '',
    '- Nivel 1',
    '  continuación del nivel 1',
    '  - Nivel 2 actualizado',
    '',
    '```js',
    'const a = 1;',
    'const b = 3;',
    '```'
  ].join('\n');

  const blocks = MarkdownVisualDiff.diffMarkdownBlocks(oldMd, newMd);
  assert.equal(blocks[0].type, 'frontmatter');
  assert.equal(blocks[0].status, 'modified');
  assert.ok(blocks[0].html.includes('md-frontmatter') && blocks[0].html.includes('tbl-row-add'));

  const calloutBlk = blocks.find((b) => b.type === 'blockquote');
  assert.ok(calloutBlk && calloutBlk.html.includes('md-callout-note') && calloutBlk.html.includes('Nota'));

  const listBlk = blocks.find((b) => b.type === 'list');
  assert.ok(listBlk && listBlk.html.includes('continuación del nivel 1'));
  assert.ok(listBlk.html.indexOf('<ul>', listBlk.html.indexOf('<ul>') + 4) !== -1, 'Debe renderizar lista anidada');

  const codeBlk = blocks.find((b) => b.type === 'code');
  assert.ok(codeBlk && codeBlk.html.includes('md-code-lang') && codeBlk.html.includes('js'));
  assert.ok(codeBlk.html.includes('md-code-diff') && codeBlk.html.includes('is-del') && codeBlk.html.includes('is-add'));
  assert.ok(codeBlk.cleanHtml && !codeBlk.cleanHtml.includes('md-code-diff'));
});

test('Fase 2: classifyFlexibleEntries (borrador v1), buildPairFromTwoFiles y extractToc', () => {
  const draft = FolderLoader.classifyFlexibleEntries([
    { relativePath: 'specs/plan-ia.md', text: '# Plan\n\n## Paso 1\n\nTexto\n\n## Paso 2\n\nMás texto' },
    { relativePath: 'specs/comparador.html', text: '<html></html>' }
  ]);
  assert.equal(draft.mode, 'draft');
  assert.equal(draft.afterMap['plan-ia.md'], '# Plan\n\n## Paso 1\n\nTexto\n\n## Paso 2\n\nMás texto');
  assert.equal(draft.afterMap['comparador.html'], undefined);

  const pair = FolderLoader.buildPairFromTwoFiles(
    { name: 'v1.md', text: '# Hola\n\nMundo' },
    { name: 'v2.md', text: '# Hola\n\nMundo 2' }
  );
  assert.equal(pair.mode, 'two-files');
  assert.equal(pair.beforeMap['v2.md'], '# Hola\n\nMundo');
  assert.equal(pair.afterMap['v2.md'], '# Hola\n\nMundo 2');

  const blocks = MarkdownVisualDiff.diffMarkdownBlocks('# Tit\n\n## Sec A\n\nUno\n\n## Sec B\n\nDos', '# Tit\n\n## Sec A\n\nUno editado\n\n## Sec B\n\nDos');
  const secABlock = blocks.find((b) => b.excerpt.includes('Uno editado'));
  const toc = MarkdownVisualDiff.extractToc(blocks, {
    [secABlock.blockIndex]: [{ id: 'c1', category: 'blocker' }]
  }, () => false);
  assert.equal(toc.length, 3);
  assert.equal(toc[1].text, 'Sec A');
  assert.equal(toc[1].hasChanges, true);
  assert.equal(toc[1].blockers, 1);
  assert.equal(toc[2].hasChanges, false);
});

test('Fase 2: detección de archivos renombrados/movidos sin falsos positivos en muestra', () => {
  const docText = Array.from({ length: 10 }, (_, i) => `Cláusula ${i + 1}: obligación de cumplimiento y revisión anual del servicio.`).join('\n');
  const beforeMap = {
    'politica-vieja.md': docText,
    'otro-borrado.md': 'Texto breve totalmente distinto sobre impresoras de oficina.'
  };
  const afterMap = {
    'docs/politica-nueva.md': docText + '\nCláusula 11: anexo.',
    'docs/nuevo-manual.md': 'Manual completamente nuevo acerca de acceso VPN corporativo.'
  };
  const cmp = FolderLoader.computeComparison(beforeMap, afterMap);
  const renamed = cmp.files.find((f) => f.status === 'renamed');
  assert.ok(renamed, 'Debe detectar politica-vieja.md -> docs/politica-nueva.md como renombrado');
  assert.equal(renamed.oldPath, 'politica-vieja.md');
  assert.equal(renamed.path, 'docs/politica-nueva.md');
  assert.equal(cmp.stats.renamedFiles, 1);
  assert.equal(cmp.files.find((f) => f.path === 'otro-borrado.md').status, 'deleted');
  assert.equal(cmp.files.find((f) => f.path === 'docs/nuevo-manual.md').status, 'added');
});

test('Fase 3: procedencia IA (origin/round), exportUnifiedDiff y exportCriticMarkup', () => {
  const mgr = FeedbackManager.createManager({ initialAuthor: 'Ana Gómez' });
  const root = mgr.addComment({
    file: 'doc.md',
    scope: 'line',
    side: 'after',
    lineNumber: 2,
    excerpt: 'Plazo de 10 días.',
    anchor: { quote: { exact: '10 días', prefix: 'Plazo de ', suffix: '.' } },
    category: 'suggestion',
    text: 'Subir a 15 días.',
    suggestion: { originalText: '10 días', proposedText: '15 días' }
  });
  assert.equal(root.origin, 'human');

  const aiReply = mgr.addReply(root.id, {
    author: 'Asistente IA',
    round: 2,
    text: 'Aplicado en la nueva versión.'
  });
  assert.equal(aiReply.origin, 'ai');
  assert.equal(aiReply.round, 2);

  const exportedJson = mgr.exportFeedbackJson({ onlyCurrentAuthor: false });
  const repExp = exportedJson.comments.find((c) => c.id === aiReply.id);
  assert.equal(repExp.origin, 'ai');
  assert.equal(repExp.round, 2);

  const aiPack = JSON.parse(mgr.exportAiRevisionPack({ format: 'json' }));
  assert.equal(aiPack.files[0].threads[0].origin, 'human');
  assert.equal(aiPack.files[0].threads[0].replies[0].origin, 'ai');
  assert.equal(aiPack.files[0].threads[0].replies[0].round, 2);

  const cmp = FolderLoader.computeComparison(
    { 'doc.md': '# Título\nPlazo de 10 días.' },
    { 'doc.md': '# Título\nPlazo de 15 días.' }
  );
  const fObj = cmp.files[0];
  const udiff = DiffEngine.exportUnifiedDiff(fObj);
  assert.ok(udiff.includes('--- a/doc.md'));
  assert.ok(udiff.includes('+++ b/doc.md'));
  assert.ok(udiff.includes('-Plazo de 10 días.'));
  assert.ok(udiff.includes('+Plazo de 15 días.'));

  // CriticMarkup export on equal + substituted lines with inline quote comment
  const critic = FeedbackManager.exportCriticMarkup(
    {
      path: 'doc.md',
      ops: DiffEngine.diffLines('# Título\nPlazo de 10 días.', '# Título\nPlazo de 15 días.')
    },
    [root],
    null,
    { onlyOpen: true, isResolvedFn: mgr.isCommentResolved }
  );
  assert.ok(critic.includes('{~~Plazo de 10 días.~>Plazo de 15 días.~~}'));
  assert.ok(critic.includes('{>>Ana Gómez [SUGERENCIA]: Subir a 15 días. | Propuesta: "15 días"<<}'));
});

test('Regresión: Myers canónico (delete antes de insert) empareja cita L23 y lista L27 en politica-vacaciones.md', () => {
  const oldMd = fs.readFileSync(path.join(PROJECT_DIR, 'antes', 'politica-vacaciones.md'), 'utf8');
  const newMd = fs.readFileSync(path.join(PROJECT_DIR, 'despues', 'politica-vacaciones.md'), 'utf8');

  const oldBlocks = MarkdownVisualDiff.parseMarkdownBlocks(oldMd);
  const newBlocks = MarkdownVisualDiff.parseMarkdownBlocks(newMd);
  const edits = DiffEngine._myersRaw(
    oldBlocks.map((b) => `${b.type}:${b.raw}`),
    newBlocks.map((b) => `${b.type}:${b.raw}`),
    (a, b) => a === b
  );
  for (let i = 1; i < edits.length; i++) {
    assert.ok(
      !(edits[i - 1].type === 'insert' && edits[i].type === 'delete'),
      'myersRaw no debe emitir insert seguido inmediatamente de delete sin equal intermedio'
    );
  }

  const blocks = MarkdownVisualDiff.diffMarkdownBlocks(oldMd, newMd);
  const quoteBlk = blocks.find((b) => b.type === 'blockquote');
  assert.ok(quoteBlk, 'Debe existir bloque blockquote');
  assert.equal(quoteBlk.status, 'modified', 'La cita L23 debe marcarse como modificada, no añadida+eliminada');
  assert.ok(quoteBlk.html.includes('md-del') && quoteBlk.html.includes('md-ins'));
  assert.equal(blocks.filter((b) => b.type === 'blockquote').length, 1);

  const orderedListBlk = blocks.find((b) => b.type === 'list' && b.excerpt.includes('Acceder al portal'));
  assert.ok(orderedListBlk, 'Debe existir la lista ordenada del procedimiento');
  assert.equal(orderedListBlk.status, 'modified', 'La lista L27 debe marcarse como modificada con diff inline');
  assert.ok(orderedListBlk.html.includes('<del class="md-del">72 horas</del>') || orderedListBlk.html.includes('72'));
  assert.ok(orderedListBlk.html.includes('<ins class="md-ins">48') && orderedListBlk.html.includes('laborables'));
  assert.equal(blocks.filter((b) => b.excerpt.includes('Acceder al portal')).length, 1);
});

test('Integración: muestras cubren renombrado, todos los callouts, frontmatter, listas anidadas, código y procedencia IA', () => {
  function walkDisk(dir, prefix) {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) out.push(...walkDisk(full, rel));
      else if (entry.isFile()) {
        if (FolderLoader.isImageFile(rel)) {
          out.push({ relativePath: rel, isAsset: true, dataUrl: 'data:image/png;base64,' + fs.readFileSync(full).toString('base64') });
        } else {
          out.push({ relativePath: rel, text: fs.readFileSync(full, 'utf8') });
        }
      }
    }
    return out;
  }

  const bundle = FolderLoader.classifyBundleEntries([
    ...walkDisk(path.join(PROJECT_DIR, 'antes'), 'antes'),
    ...walkDisk(path.join(PROJECT_DIR, 'despues'), 'despues'),
    ...walkDisk(path.join(PROJECT_DIR, 'feedback'), 'feedback')
  ]);

  const cmp = FolderLoader.computeComparison(bundle.beforeMap, bundle.afterMap, { includeNonMd: false });
  const byPath = Object.fromEntries(cmp.files.map((f) => [f.path, f]));

  const renamed = byPath['politicas/normativa-trabajo-remoto.md'];
  assert.ok(renamed, 'Debe incluir politicas/normativa-trabajo-remoto.md');
  assert.equal(renamed.status, 'renamed');
  assert.equal(renamed.oldPath, 'protocolo-teletrabajo.md');

  const showcase = byPath['guias/guia-capacidades-markdown.md'];
  assert.ok(showcase && showcase.status === 'modified');
  const blks = MarkdownVisualDiff.diffMarkdownBlocks(showcase.oldText, showcase.newText, {
    docPath: showcase.path,
    beforeAssets: bundle.beforeAssets,
    afterAssets: bundle.afterAssets,
    sharedAssets: bundle.sharedAssets
  });
  const htmlAll = blks.map((b) => b.html).join('\n');
  assert.equal(blks[0].type, 'frontmatter');
  assert.equal(blks[0].status, 'modified');
  for (const cType of ['note', 'tip', 'important', 'warning', 'caution']) {
    assert.ok(htmlAll.includes(`md-callout-${cType}`), `Debe renderizar callout ${cType}`);
  }
  assert.ok(htmlAll.includes('<strong>') && htmlAll.includes('<code>') && htmlAll.includes('href="https://docs.ejemplo.com/estandares"'));
  assert.ok(htmlAll.includes('md-code-diff') && htmlAll.includes('md-code-lang'));
  assert.ok(htmlAll.includes('<ul>') && htmlAll.includes('<ol>'));
  assert.ok(htmlAll.includes('<img class="md-inline-img"'));

  const toc = MarkdownVisualDiff.extractToc(blks, {}, () => false);
  assert.ok(toc.length >= 6 && toc.some((e) => e.level === 4), 'TOC debe incluir niveles jerárquicos hasta ####');

  const mgr = FeedbackManager.createManager({ initialAuthor: 'Tester' });
  mgr.importFeedbackPayloads(bundle.feedbackJsonEntries.map((f) => ({ filename: f.filename, data: f.rawText })));
  assert.ok(mgr.getAuthors().includes('Elena Torres'));
  assert.ok(mgr.getAuthors().includes('Asistente IA'));
  assert.equal(mgr.isCommentResolved('cmt_sample_elena_3'), true);
  const aiRep = mgr.getReplies('cmt_sample_elena_1').find((r) => r.id === 'cmt_sample_ai_reply_1');
  assert.ok(aiRep && aiRep.origin === 'ai' && aiRep.round === 2);
  assert.ok(mgr.getComments({ file: 'protocolo-teletrabajo.md', onlyRoot: true }).length >= 1);
});
