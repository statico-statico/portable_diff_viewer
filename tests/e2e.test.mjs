import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

import { ProjectLoader } from '../src/core/projectLoader.js';
import { SnapshotExporter } from '../src/core/snapshotExporter.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const HTML_PATH = path.join(ROOT_DIR, 'comparador.html');
const CORP_DIR = path.join(ROOT_DIR, 'proyectos', 'documentacion-corporativa');

function findBrowserExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
  ];
  const found = candidates.find((p) => p && fs.existsSync(p));
  if (found) return found;
  try {
    const pwPath = chromium.executablePath();
    if (pwPath && fs.existsSync(pwPath)) return pwPath;
  } catch {}
  return null;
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

function buildTempSnapshotHtml() {
  const rawHtml = fs.readFileSync(HTML_PATH, 'utf8');
  const entries = walkDisk(CORP_DIR, 'documentacion-corporativa');
  const ws = ProjectLoader.classifyWorkspaceEntries(entries);
  const corp = ws.projects[0];
  const snap = SnapshotExporter.buildProjectSnapshotPayload({
    project: corp,
    selectedBaseId: 'iteracion_2',
    selectedTargetId: 'iteracion_3',
    includeAllIterations: true,
    includeComments: true,
    currentTargetFeedbackJson: null,
    reportMeta: { title: 'Snapshot E2E', note: 'Prueba automatizada' }
  });
  const exported = SnapshotExporter.buildSnapshotHtml(rawHtml, snap);
  const tempPath = path.join(os.tmpdir(), `comparador_e2e_${Date.now()}.html`);
  fs.writeFileSync(tempPath, exported, 'utf8');
  return tempPath;
}

test('E2E Browser: comparador.html landing, snapshot v2.0, TOC, evolución, verify hint y gate de aprobación', async (t) => {
  const executablePath = findBrowserExecutable();
  assert.ok(executablePath, 'Debe existir Chrome o Edge instalado para pruebas E2E');

  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage']
  });

  let tempSnapPath = null;
  try {
    // 1. Direct file:// load -> LandingView & Theme toggle
    await t.test('Landing view y cambio de tema en file://', async () => {
      const page = await browser.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });

      await page.goto(pathToFileURL(HTML_PATH).href, { waitUntil: 'load' });
      await page.waitForSelector('.landing-view');
      const title = await page.textContent('.landing-title');
      assert.ok(title.includes('Comparador Portable'));

      await page.click('button[title="Cambiar tema"]');
      const theme = await page.getAttribute('html', 'data-theme');
      assert.equal(theme, 'dark');
      assert.deepEqual(errors, []);
      await page.close();
    });

    // 2. Snapshot v2.0: TOC, File Evolution, Verify Hint, views, Project Summary & baseline switch
    await t.test('Snapshot v2.0: latest iteracion_3, TOC, evolución, verify-hint y modales', async () => {
      tempSnapPath = buildTempSnapshotHtml();
      const page = await browser.newPage({ viewport: { width: 1366, height: 860 } });
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });

      await page.goto(pathToFileURL(tempSnapPath).href, { waitUntil: 'load' });
      await page.waitForSelector('.workspace-view');
      assert.equal(await page.inputValue('#sel-target-iter'), 'iteracion_3');
      assert.equal(await page.inputValue('#sel-base-iter'), 'iteracion_2');

      // Ensure politica-vacaciones.md is selected so TOC & verify-hint appear
      const pvItem = page.locator('.file-item', { hasText: 'politica-vacaciones.md' }).first();
      await pvItem.click();

      await page.waitForSelector('.md-toc-box');
      const tocCount = await page.locator('.md-toc-item').count();
      assert.ok(tocCount >= 2, `Debe mostrar al menos 2 secciones en el índice (encontradas: ${tocCount})`);

      await page.waitForSelector('.file-evolution-strip');
      assert.equal(await page.locator('.evo-chip').count(), 3);

      // Expand all comments and verify inherited verify-hint banner + AI provenance badge
      await page.click('button:has-text("Expandir")');
      await page.waitForSelector('.verify-hint-banner');
      await page.waitForSelector('.origin-badge.is-ai');

      // Switch to Vista final limpia inside Visual Markdown and back
      await page.click('button:has-text("Vista final limpia")');
      await page.waitForFunction(
        () => document.querySelectorAll('.md-block-content ins.md-ins, .md-block-content del.md-del').length === 0,
        null,
        { timeout: 5000 }
      );
      assert.equal(await page.locator('.md-block-content ins.md-ins, .md-block-content del.md-del').count(), 0);
      await page.click('button:has-text("Control de cambios")');
      await page.waitForFunction(
        () => document.querySelectorAll('.md-block-content ins.md-ins, .md-block-content del.md-del').length > 0,
        null,
        { timeout: 5000 }
      );

      // Inspect showcase guia-capacidades-markdown.md (frontmatter, code diff, callout, H4 TOC)
      await page.locator('.file-item', { hasText: 'guia-capacidades-markdown.md' }).first().click();
      await page.waitForSelector('.md-callout-note');
      await page.waitForSelector('.md-toc-item.lvl-4');
      // Verify sticky TOC stays visible when scrolling down and both left columns collapse/expand
      const tocStaysVisible = await page.evaluate(() => {
        const scroller = document.querySelector('.diff-scroll');
        const toc = document.querySelector('.md-toc-sidebar');
        if (!scroller || !toc) return false;
        scroller.scrollTop = scroller.scrollHeight;
        const sRect = scroller.getBoundingClientRect();
        const tRect = toc.getBoundingClientRect();
        scroller.scrollTop = 0;
        return tRect.top >= sRect.top - 4 && tRect.bottom <= sRect.bottom + 4;
      });
      assert.equal(tocStaysVisible, true, 'El índice lateral sticky debe seguir visible al hacer scroll');
      await page.click('button[aria-label="Ocultar índice del documento"]');
      await page.waitForSelector('.md-toc-rail');
      await page.click('.md-toc-rail');
      await page.waitForSelector('.md-toc-sidebar');
      await page.click('button[aria-label="Ocultar lista de archivos"]');
      await page.waitForSelector('.sidebar-rail');
      await page.click('.sidebar-rail');
      await page.waitForSelector('.sidebar');
      // Compare iteracion_1 -> iteracion_2 to see frontmatter table diff and code line diff
      await page.selectOption('#sel-base-iter', 'iteracion_1');
      await page.selectOption('#sel-target-iter', 'iteracion_2');
      await page.locator('.file-item', { hasText: 'guia-capacidades-markdown.md' }).first().click();
      await page.waitForSelector('.md-frontmatter-table');
      await page.waitForSelector('.md-code-diff');
      // Restore default iteracion_2 -> iteracion_3
      await page.selectOption('#sel-target-iter', 'iteracion_3');
      await page.selectOption('#sel-base-iter', 'iteracion_2');
      await pvItem.click();

      // Open Comments drawer -> AiExportModal and verify Unified Diff & CriticMarkup format options
      await page.click('button:has-text("Comentarios")');
      await page.click('button:has-text("Exportar para IA")');
      await page.waitForSelector('#sel-ai-format');
      await page.selectOption('#sel-ai-format', 'unified_diff');
      const diffPreview = await page.inputValue('.modal-card textarea');
      assert.ok(diffPreview.includes('--- a/') && diffPreview.includes('+++ b/'));
      await page.selectOption('#sel-ai-format', 'criticmarkup');
      const criticPreview = await page.inputValue('.modal-card textarea');
      assert.ok(criticPreview.includes('{~~') || criticPreview.includes('{>>'));
      await page.keyboard.press('Escape');
      await page.click('button:has-text("Comentarios")');

      // Keyboard Shortcuts modal via '?' key
      await page.keyboard.press('?');
      await page.waitForSelector('.shortcuts-modal');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('.shortcuts-modal'), null, { timeout: 3000 });

      // Open comment navigation buttons (💬↓ / 💬↑)
      await page.click('button:has-text("💬↓")');
      await page.click('button:has-text("💬↑")');

      // Interactive Image Comparator (slider / curtain & onion modes)
      await page.locator('.md-img-diff-grid img.md-inline-img').first().click();
      await page.waitForSelector('.img-compare-stage');
      assert.equal(await page.inputValue('.img-compare-range'), '50');
      await page.locator('.img-compare-range').fill('75');
      const clipStyle = await page.locator('.img-compare-before-clip').getAttribute('style');
      assert.ok(clipStyle && clipStyle.includes('25%'), `clipPath esperado con 25%, recibido: ${clipStyle}`);
      await page.click('.img-compare-modal button:has-text("Superposición")');
      await page.waitForSelector('.img-compare-opacity-range');
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('.img-compare-stage'), null, { timeout: 3000 });

      // Switch to Split and Unified views
      await page.click('.segmented button:has-text("Lado a lado")');
      await page.waitForSelector('table.diff-table');
      await page.click('.segmented button:has-text("Unificado")');
      await page.waitForSelector('table.diff-table');
      await page.click('.segmented button:has-text("Visual Markdown")');

      // Open Project Summary Modal
      await page.click('button:has-text("Proyecto")');
      await page.waitForSelector('.project-summary-table');
      assert.equal(await page.locator('.project-summary-table tbody tr').count(), 3);
      await page.keyboard.press('Escape');

      // Switch to iteracion_1 (baseline reading mode)
      await page.selectOption('#sel-target-iter', 'iteracion_1');
      await page.waitForSelector('.pill-base');
      const baseText = await page.textContent('.pill-base');
      assert.ok(baseText.includes('Versión base'));

      assert.deepEqual(errors, []);
      await page.close();
    });

    // 3. Editable mode via directory upload -> Approval Gate + ProjectMetaModal
    await t.test('Carga de carpeta real: gate de aprobación ante bloqueantes y edición de proyecto', async () => {
      const page = await browser.newPage({ viewport: { width: 1366, height: 860 } });
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });

      await page.goto(pathToFileURL(HTML_PATH).href, { waitUntil: 'load' });
      await page.waitForSelector('.landing-view');

      const input = page.locator('input[type="file"][webkitdirectory]');
      await input.setInputFiles(CORP_DIR);
      await page.waitForSelector('.workspace-view');
      assert.equal(await page.inputValue('#sel-target-iter'), 'iteracion_3');

      // Try switching status to 'approved' -> must trigger ApprovalGateModal because open blocker exists
      await page.selectOption('select[aria-label="Estado de la iteración"]', 'approved');
      await page.waitForSelector('.gate-warning-banner');
      assert.ok((await page.textContent('.gate-blocker-list')).includes('politica-vacaciones.md'));
      await page.keyboard.press('Escape');

      // Open Project Summary -> click Editar proyecto -> ProjectMetaModal opens
      await page.click('button:has-text("Proyecto")');
      await page.waitForSelector('.project-summary-table');
      await page.click('button:has-text("Editar proyecto")');
      await page.waitForSelector('#proj-meta-name');
      assert.equal(await page.inputValue('#proj-meta-name'), 'Documentación Corporativa 2026');

      assert.deepEqual(errors, []);
      await page.close();
    });

    // 4. Quick modes (1 file / 2 files) & Ctrl+S download shortcut
    await t.test('Modos rápidos (1 archivo / 2 archivos) y atajo Ctrl+S', async () => {
      const context = await browser.newContext({ viewport: { width: 1366, height: 860 }, acceptDownloads: true });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });

      await page.goto(pathToFileURL(HTML_PATH).href, { waitUntil: 'load' });
      await page.waitForSelector('.landing-view');

      await page.fill('input[placeholder="Ej: Ana Gómez"]', 'QA Bot');

      // 1-file quick draft mode
      await page.locator('#input-single-file').setInputFiles(path.join(CORP_DIR, 'iteracion_3', 'politica-vacaciones.md'));
      await page.waitForSelector('.workspace-view');
      await page.waitForSelector('.pill-base');

      // Ctrl+S shortcut triggers feedback JSON download
      const downloadPromise = page.waitForEvent('download');
      await page.keyboard.press('Control+s');
      const download = await downloadPromise;
      assert.match(download.suggestedFilename(), /feedback_qa_bot\.json$/i);

      // Return to landing and test 2-file quick comparison mode
      await page.click('button:has-text("Cambiar")');
      await page.waitForSelector('.landing-view');
      await page.click('button:has-text("Comparar 2 archivos")');
      await page.locator('#input-two-before').setInputFiles(path.join(CORP_DIR, 'iteracion_1', 'politica-vacaciones.md'));
      await page.locator('#input-two-after').setInputFiles(path.join(CORP_DIR, 'iteracion_2', 'politica-vacaciones.md'));
      await page.click('.two-files-panel button:has-text("Comparar")');
      await page.waitForSelector('.workspace-view');
      await page.waitForSelector('.pill-mod');

      assert.deepEqual(errors, []);
      await context.close();
    });

    // 5. Baseline-only snapshot with feedback_carryover.json preserves inherited badge & verify-hint banner
    await t.test('Snapshot baseline con feedback_carryover.json muestra badge heredado y verify-hint', async () => {
      const rawHtml = fs.readFileSync(HTML_PATH, 'utf8');
      const docText = '# Política Demo\n\nTexto actualizado por IA en la nueva iteración.\n';
      const coJson = {
        schemaVersion: '1.2',
        reviewer: 'Carry-over Automático',
        resolutions: {},
        comments: [
          {
            id: 'cmt_e2e_co_1',
            parentId: null,
            file: 'politica.md',
            scope: 'line',
            side: 'after',
            lineNumber: 3,
            excerpt: 'Texto actualizado por IA en la nueva iteración.',
            anchor: {
              lineNumber: 3,
              side: 'after',
              exactText: 'Texto actualizado por IA en la nueva iteración.',
              contextBefore: '',
              contextAfter: '',
              sectionHeading: '# Política Demo'
            },
            category: 'suggestion',
            author: 'Elena Torres',
            origin: 'human',
            text: 'Revisar redacción tras release.',
            inheritedFrom: 'iteracion_1',
            carryOver: {
              fromIteration: 'iteracion_1',
              firstIteration: 'iteracion_1',
              status: 'fuzzy',
              note: 'Texto editado (original L3)',
              previousFile: 'politica.md',
              previousLine: 3
            },
            createdAt: '2026-12-20T10:00:00.000Z',
            updatedAt: '2026-12-20T10:00:00.000Z'
          }
        ]
      };
      const proj = {
        id: 'co-demo',
        name: 'Demo Carry-over',
        description: '',
        meta: { schemaVersion: '2.0', name: 'Demo Carry-over' },
        sharedAssets: {},
        iterations: [
          {
            id: 'iteracion_2',
            number: 2,
            meta: { id: 'iteracion_2', number: 2, title: 'Iter 2', status: 'in_review' },
            textMap: { 'politica.md': docText },
            assets: {},
            feedbackJsonEntries: [{ filename: 'feedback_carryover.json', rawText: JSON.stringify(coJson) }]
          }
        ]
      };
      const snap = SnapshotExporter.buildProjectSnapshotPayload({
        project: proj,
        selectedBaseId: null,
        selectedTargetId: 'iteracion_2',
        includeAllIterations: true,
        includeComments: true,
        reportMeta: { title: 'Snapshot Carry-over E2E' }
      });
      const coPath = path.join(os.tmpdir(), `comparador_co_e2e_${Date.now()}.html`);
      fs.writeFileSync(coPath, SnapshotExporter.buildSnapshotHtml(rawHtml, snap), 'utf8');

      const page = await browser.newPage({ viewport: { width: 1366, height: 860 } });
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });

      try {
        await page.goto(pathToFileURL(coPath).href, { waitUntil: 'load' });
        await page.waitForSelector('.workspace-view');
        await page.waitForSelector('.pill-base');
        await page.click('button:has-text("Expandir")');
        await page.waitForSelector('.inherited-badge');
        await page.waitForSelector('.verify-hint-banner');
        const badgeTxt = await page.textContent('.inherited-badge');
        assert.ok(badgeTxt && badgeTxt.includes('iteracion_1'));
        assert.deepEqual(errors, []);
      } finally {
        await page.close();
        if (fs.existsSync(coPath)) fs.unlinkSync(coPath);
      }
    });
  } finally {
    await browser.close();
    if (tempSnapPath && fs.existsSync(tempSnapPath)) {
      fs.unlinkSync(tempSnapPath);
    }
  }
});
