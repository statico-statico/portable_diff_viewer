# Arquitectura, seguridad y desarrollo

Guía técnica para quienes mantienen o extienden el **Comparador Portable de Markdown v2.0**.

---

## 1. Principio de diseño: HTML único y offline

La aplicación se desarrolla en **React 18 + CSS3 + Vite** y se compila en modo `singlefile` (bundle **IIFE** + CSS plano) ensamblado por `scripts/assemble-html.mjs` dentro de `comparador.html`:
- Cero `<script src=...>` o `<link href="https://...">` externos.
- Funciona directamente bajo `file://` en navegadores modernos.
- `scripts/assemble-html.mjs` valida que no existan `</script>` / `</style>` sin escapar, comprueba sintaxis JS con `new vm.Script(...)` y garantiza exactamente 2 cierres `</script>` (uno para el bundle de la app y otro para `#embedded-diff-data`).

---

## 2. Mapa de módulos

```text
src/
├── main.jsx                       # Punto de entrada React
├── App.jsx                        # Orquestación UI (~1.643 líneas)
├── core/                          # Motores puros sin dependencias de React
│   ├── diffEngine.js              # Myers lineal (CWE-400) con orden canónico, wordDiff, Unified Diff
│   ├── markdownVisualDiff.js      # Parser/diff Markdown, Frontmatter YAML, alertas, TOC H1-H4, cleanHtml
│   ├── iterationModel.js          # Parsing/orden numérico de iteraciones y metadatos iteration.json
│   ├── projectLoader.js           # Autodetección, File System Access API, renombrados, modos 1/2 archivos
│   ├── projectSummary.js          # Resumen ejecutivo multi-iteración y exportación a acta Markdown
│   ├── feedbackManager.js         # Fusión, carry-over, origin/round, CriticMarkup, CSV seguro, borradores
│   ├── commentRelocator.js        # Reubicación de anclas + integración con metadata carryOver
│   ├── snapshotExporter.js        # Empaquetado y lectura de snapshots HTML v2.0
│   └── autoRefreshController.js   # Temporizador de auto-refresco con pausa en visibilitychange
├── hooks/                         # Custom hooks extraídos de App.jsx
│   ├── useWorkspaceLoader.js      # Carga de carpetas, modos virtuales, snapshots y navegación de iteraciones
│   ├── useFeedbackPersistence.js  # Borradores, beforeunload, guardado, retry-save y refresco en disco
│   ├── useAutoRefresh.js          # Ciclo de vida de AutoRefreshController y controles UI
│   └── useKeyboardShortcuts.js    # SHORTCUTS_LIST y listener global (?, Ctrl+S, Ctrl+Shift+F, Alt+↑/↓...)
├── components/                    # Componentes UI (modales, vistas diff, drawer, lightbox comparador)
├── styles/                        # CSS3 modular con tokens claro/oscuro
└── utils/uiHelpers.js             # Utilidades de mapeo, descargas y formato
```

---

## 3. Motores clave

- **Myers lineal con orden canónico (`diffEngine.js`):** evita explosión cuadrática en archivos grandes divergentes (`4000×4000` en `<250 ms`) y normaliza cada bloque modificado como `delete` antes que `insert` para que el emparejamiento visual y el diff por línea sean deterministas.
- **Visual Markdown (`markdownVisualDiff.js`):** genera simultáneamente `html` (diff visual) y `cleanHtml` (vista final limpia) por bloque, preserva estilos inline dentro de `<del>` / `<ins>`, soporta tablas, Frontmatter YAML, listas anidadas, bloques de código con diff por línea y alertas corporativas.
- **Detección de renombrados (`projectLoader.js` y `review_round_helper.py`):** empareja archivos eliminados y creados de la misma clase (Markdown vs otro texto) con similitud ≥ `0.60`.
- **Reubicación de comentarios (`commentRelocator.js` y `review_round_helper.py`):** estrategia en cascada (`exact` → `relocated` → `quote` → `fuzzy` → `projected` → `section_fallback` → `on_deleted` → `outdated`), respetando el estado previo `carryOver` calculado en Python al publicar la iteración.

---

## 4. Endurecimiento de seguridad

| Riesgo | Mitigación aplicada |
| --- | --- |
| **CWE-79 (XSS)** | `sanitizeUrl()` bloquea `javascript:`, `vbscript:`, `data:text/html`, `//`, `\\` y caracteres de control; escape HTML en render Markdown, diff inline, tablas y alertas. |
| **CWE-1236 (CSV Injection)** | `exportStatusSummaryCsv()` neutraliza celdas que empiezan por `=`, `+`, `-`, `@`, `\t` o `\r`. |
| **CWE-400 (DoS en diff)** | Algoritmo Myers en espacio lineal en `DiffEngine`. |
| **Symlink / Junction / Path Traversal** | `review_round_helper.py` y `review_round_mcp.py` rechazan enlaces simbólicos/junctions (`_assert_no_symlinks_in_tree`, `O_NOFOLLOW`) y validan confinamiento con `_is_within_dir()`. |
| **XSS en Snapshot HTML** | `SnapshotExporter` escapa secuencias peligrosas (`</script>`, `$&`, etc.) al incrustar datos en `#embedded-diff-data`. |

---

## 5. Desarrollo, pruebas y CI

Requisitos: **Node.js 18+**, **Python 3.9+** y Chrome/Edge (o Chromium instalado por Playwright) para las pruebas E2E.

```powershell
npm install        # Instalar dependencias de desarrollo (solo devs)
npm run dev        # Servidor local de desarrollo con HMR (puerto 5173)
npm run build      # Compila dist/ y genera comparador.html autocontenido
npm test           # Suite unitaria e integración (Node.js: 21 tests)
npm run test:py    # Suite unittest CLI + MCP (Python: 10 tests)
npm run test:e2e   # Suite E2E en navegador real sobre file:// (Playwright: 6 tests)
npm run test:all   # Ejecuta las tres suites en cadena
```

El workflow **`.github/workflows/ci.yml`** se ejecuta en cada `push` y `pull_request` sobre `ubuntu-latest` (Node 22 + Python 3.12), instalando dependencias (`npm ci`), compilando `comparador.html` (`npm run build`), asegurando Chromium disponible y ejecutando `npm run test:all`.

> Los usuarios finales **no** necesitan Node.js, Python ni `node_modules/`: solo necesitan `comparador.html`.
