#!/usr/bin/env node
/**
 * Build zero-dependency single-file deliverable `comparador.html` from `src/`.
 *
 * Usage:
 *   node scripts/build.mjs          # Build and write comparador.html
 *   node scripts/build.mjs --check  # Verify comparador.html matches src/
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const SRC_DIR = path.join(ROOT_DIR, 'src');
const OUT_FILE = path.join(ROOT_DIR, 'comparador.html');

const JS_MODULES = [
  'preamble.js',
  'diff-engine.js',
  'markdown-visual.js',
  'folder-loader.js',
  'feedback-manager.js',
  'snapshot-exporter.js',
  'comment-relocator.js',
  'auto-refresh.js',
  'api-export.js',
  'ui-app.js'
];

function readLf(filePath) {
  return fs.readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n');
}

export function buildHtml() {
  const template = readLf(path.join(SRC_DIR, 'template.html'));
  const css = readLf(path.join(SRC_DIR, 'styles.css')).replace(/\n$/, '');
  const js = JS_MODULES.map((name) => readLf(path.join(SRC_DIR, 'js', name)).replace(/\n$/, '')).join('\n');

  if (!template.includes('/*__COMPARADOR_CSS__*/')) {
    throw new Error('src/template.html must contain /*__COMPARADOR_CSS__*/ placeholder');
  }
  if (!template.includes('/*__COMPARADOR_JS__*/')) {
    throw new Error('src/template.html must contain /*__COMPARADOR_JS__*/ placeholder');
  }

  let output = template.replace('/*__COMPARADOR_CSS__*/', () => css);
  output = output.replace('/*__COMPARADOR_JS__*/', () => js);
  if (!output.endsWith('\n')) output += '\n';
  return output;
}

const isDirectCli = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isDirectCli) {
  const isCheck = process.argv.includes('--check');
  const built = buildHtml();

  if (isCheck) {
    const existing = fs.existsSync(OUT_FILE) ? readLf(OUT_FILE) : '';
    if (existing !== built) {
      console.error('comparador.html is out of sync with src/. Run: node scripts/build.mjs');
      process.exit(1);
    }
    console.log('comparador.html is up to date with src/.');
  } else {
    fs.writeFileSync(OUT_FILE, built, 'utf8');
    console.log(`Built ${path.relative(ROOT_DIR, OUT_FILE)} (${Buffer.byteLength(built, 'utf8')} bytes).`);
  }
}
