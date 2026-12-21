import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const CSS_PATH = path.join(DIST_DIR, 'app.css');
const JS_PATH = path.join(DIST_DIR, 'app.iife.js');
const OUT_PATH = path.join(ROOT_DIR, 'comparador.html');

function escapeClosingTag(source, tagName) {
  const re = new RegExp(`</(${tagName})`, 'gi');
  return source.replace(re, '<\\/$1');
}

function main() {
  if (!fs.existsSync(JS_PATH)) {
    throw new Error(`No se encontró el bundle JS compilado en ${JS_PATH}`);
  }
  const rawCss = fs.existsSync(CSS_PATH) ? fs.readFileSync(CSS_PATH, 'utf8') : '';
  const rawJs = fs.readFileSync(JS_PATH, 'utf8');

  const safeCss = escapeClosingTag(rawCss, 'style');
  const safeJs = escapeClosingTag(rawJs, 'script');

  const html = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Comparador Portable de Markdown</title>
<style>
${safeCss}
</style>
</head>
<body>
<div id="root"></div>
<script id="embedded-diff-data" type="application/json">null</script>
<script>
${safeJs}
</script>
</body>
</html>
`;

  // Validation checks
  if (/<script[^>]+src=/i.test(html)) {
    throw new Error('Validación fallida: comparador.html contiene un <script src=...> externo.');
  }
  if (/<link[^>]+href=["']https?:/i.test(html)) {
    throw new Error('Validación fallida: comparador.html contiene un <link href="http..."> externo.');
  }

  // Validate JS syntax after escaping and ensure no unescaped </script remains inside the bundle
  if (/<\/script/i.test(safeJs)) {
    throw new Error('Validación fallida: quedó un </script sin escapar dentro del JS compilado.');
  }
  if (/<\/style/i.test(safeCss)) {
    throw new Error('Validación fallida: quedó un </style sin escapar dentro del CSS compilado.');
  }
  // Syntax check
  new vm.Script(safeJs, { filename: 'app.iife.js' });

  const closeScripts = (html.match(/<\/script>/gi) || []).length;
  if (closeScripts !== 2) {
    throw new Error(`Validación fallida: se esperaban exactamente 2 etiquetas </script> de cierre (encontradas: ${closeScripts}).`);
  }
  if (!/<script id="embedded-diff-data" type="application\/json">null<\/script>/i.test(html)) {
    throw new Error('Validación fallida: falta el contenedor #embedded-diff-data intacto.');
  }

  fs.writeFileSync(OUT_PATH, html, 'utf8');
  const sizeKb = (Buffer.byteLength(html, 'utf8') / 1024).toFixed(1);
  console.log(`Generado ${OUT_PATH} (${sizeKb} KB, autocontenido, sintaxis JS verificada, 2 cierres </script>).`);
}

main();
