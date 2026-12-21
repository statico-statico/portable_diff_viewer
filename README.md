# Comparador Portable de Markdown (v2.0)

Herramienta construida con **React.js + CSS3** que se compila en un **único archivo HTML autocontenido** (`comparador.html`) para revisar cambios entre **proyectos e iteraciones** (`iteracion_1/`, `iteracion_2/`, ...) al estilo `git diff`, sin instalar nada, sin Git y sin conexión a internet.

---

## Estructura de carpetas (`proyectos/` e iteraciones)

```text
portable_diff_analycer/
├── comparador.html              <- Herramienta compilada autocontenida (doble clic)
├── abrir_comparador.cmd         <- Lanzador opcional Windows (detecta %USERNAME%)
├── proyectos/
│   ├── documentacion-corporativa/
│   │   ├── project.json         <- Metadatos del proyecto (nombre, descripción)
│   │   ├── iteracion_1/
│   │   │   ├── iteration.json   <- Estado y título (draft|in_review|changes_requested|approved|archived)
│   │   │   ├── politica-vacaciones.md
│   │   │   └── img/
│   │   ├── iteracion_2/
│   │   │   ├── iteration.json
│   │   │   ├── politica-vacaciones.md
│   │   │   └── feedback/
│   │   │       ├── feedback_maria_lopez.json
│   │   │       └── feedback_carlos_ruiz.json
│   │   └── iteracion_3/
│   │       ├── iteration.json
│   │       ├── politica-vacaciones.md
│   │       └── feedback/
│   │           └── feedback_ai_assistant.json
│   └── lanzamiento-producto/
│       ├── project.json
│       ├── iteracion_1/
│       └── iteracion_2/
├── src/                         <- Código fuente React + CSS3 + motores puros
│   ├── core/                    <- DiffEngine, MarkdownVisualDiff, ProjectLoader, IterationModel...
│   ├── components/              <- Componentes UI React
│   ├── styles/                  <- Sistema de diseño CSS3 modular (claro/oscuro)
│   └── utils/
├── scripts/assemble-html.mjs    <- Ensambla dist/ en comparador.html único
└── tests/comparador.test.mjs    <- Tests automatizados (Node.js)
```

> **Autodetección inteligente:** puedes abrir tanto la carpeta raíz `proyectos/` (aparece la galería para elegir/cambiar de proyecto) como directamente la carpeta de un proyecto concreto (entra directo a sus iteraciones). **No hay fallback a la antigua estructura `antes/` + `despues/`.**

---

## Guía rápida para usuarios de negocio

1. **Abrir la herramienta:** haz doble clic en **`comparador.html`** (o en **`abrir_comparador.cmd`** en Windows para pre-rellenar tu usuario).
2. **Abrir tu carpeta:** pulsa **"Seleccionar carpeta"** o arrastra `proyectos/` o la carpeta de un proyecto concreto.
3. **Por defecto en la última iteración:** al elegir proyecto se abre automáticamente la **última iteración** comparada contra la anterior (`N-1 → N`). Si un proyecto tiene una sola iteración se muestra en modo **lectura base** (sin sombreado verde artificial).
4. **Comparar cualquier par de iteraciones:** en la barra superior de iteraciones puedes elegir libremente `Base` (cualquier otra iteración o *Sin base*) e `Iteración` objetivo.
5. **Estado de la iteración (`iteration.json`):** cambia el estado directamente desde la barra (`✏️ Borrador`, `🔍 En revisión`, `🟠 Cambios solicitados`, `✅ Aprobada`, `📦 Archivada`) o edita título/notas y consulta la línea temporal en **ℹ Iteración**.
6. **Feedback y trazabilidad entre iteraciones:**
   - Cada iteración almacena su feedback en `<iteracion>/feedback/feedback_<usuario>.json`.
   - Si la iteración base tiene hilos abiertos, el botón **🔗 Hilos base (N)** los reubica y proyecta automáticamente sobre la nueva iteración sin ensuciar tus cambios.
   - Guarda tus cambios con **💾 Guardar feedback**, usa **Auto-refresco** (30 s por defecto) y exporta para IA con **🤖 Exportar para IA**.
7. **Snapshots HTML (v2.0):** pulsa **📦 Exportar HTML** para generar un informe autocontenido (opcionalmente incluyendo **todas las iteraciones del proyecto** para navegar por el historial sin carpetas).

---

## Flujo con Asistente IA

Consulta [.github/skills/markdown-review-round/SKILL.md](.github/skills/markdown-review-round/SKILL.md) para gestionar iteraciones desde CLI con `review_round_helper.py` (`list-iterations`, `export`, `new-iteration`, `set-status`, `write-ai-feedback`).

---

## Novedades clave en v2.0+

- **Gate de aprobación:** impide marcar una iteración como `✅ Aprobada` sin aviso si quedan bloqueantes abiertos.
- **Auto-refresco ampliado:** vigila `feedback/*.json`, cambios de estado en `iteration.json` y nuevas carpetas `iteracion_{N+1}/` creadas en disco.
- **Badge de verificación en hilos heredados:** destaca hilos traídos de la iteración anterior cuyo texto ya cambió (`fuzzy`/`projected`/`on_deleted`) con botón rápido **✓ Marcar resuelto**.
- **Índice navegable (TOC) en Visual Markdown:** navegación por secciones `H1–H4` con indicadores de cambios y comentarios abiertos.
- **Evolución de archivo y Resumen ejecutivo de proyecto:** barra de evolución por iteración en el encabezado del archivo y modal **📈 Proyecto** exportable a acta Markdown.
- **Alertas Markdown corporativas (`[!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]`, `[!CAUTION]`)** y **persistencia de preferencias + borradores locales por `proyecto::iteración`**.
- **Gestión de `project.json`:** edición de nombre/descripción y creación de nuevos proyectos (`+ Nuevo proyecto`) desde la galería.
- **Visual Markdown y Diff enriquecido:**
  - Orden canónico de ediciones en Myers (`delete` antes que `insert` dentro de bloques modificados).
  - Diff en línea conservando `**negrita**`, `*cursiva*`, `` `código` ``, `~~tachado~~` y enlaces sanitizados.
  - Tabla diff para **Frontmatter YAML**, **listas anidadas/multilínea**, **diff línea a línea en bloques de código** con etiqueta de lenguaje e índice TOC ampliado a **`H1–H4`**.
  - Conmutador **Control de cambios / Vista final limpia** dentro de Visual Markdown.
  - **Detección automática de renombrados** (`protocolo-teletrabajo.md → politicas/normativa-trabajo-remoto.md`) preservando comentarios.
  - **Modos rápidos** en la pantalla inicial (**Revisar 1 archivo** y **Comparar 2 archivos**) sin preparar carpetas.
  - Navegación rápida entre hilos abiertos (**`💬↑` / `💬↓`** o `Alt+Shift+↑/↓`).
- **Flujo IA y exportaciones avanzadas:**
  - Badges de procedencia IA (**`🤖 IA`**, **`Ronda N`**) y aviso de respuesta IA pendiente de verificación humana.
  - Formatos adicionales en **Exportar para IA**: **Unified Diff (`.diff`)** y **CriticMarkup (`.critic.md`)**.
  - Subcomando CLI **`apply-suggestions`** (aplicación determinista de sugerencias literales con `--dry-run` y `--include-base-open`).
  - Subcomandos CLI **`reanchor-feedback`** y **`release-iteration`**: recalculan anclas y renombrados de hilos abiertos (cadena `1 → 2 → ... → N`) en `iteracion_{N+1}/feedback/feedback_carryover.json` preservando el banner de verificación humana en `comparador.html` (`carryOver`, `resolutions: {}`), escriben respuestas IA y actualizan estados en un solo paso.
  - Servidor MCP local sin dependencias: `.github/skills/markdown-review-round/scripts/review_round_mcp.py` (9 herramientas).
- **Guardado resiliente, atajos y comparador de imágenes:**
  - Atajo **`Ctrl / ⌘ + S`** para guardar feedback y botón **`↻ Reintentar`** (más notificación de alerta) cuando falla la escritura en `feedback/`.
  - Modal de atajos de teclado (**`?`** / botón `⌨️`) con todos los atajos de navegación, guardado y búsqueda.
  - **Comparador interactivo de imágenes** al hacer clic sobre diagramas modificados: modos **Cortina (slider)**, **Superposición (opacidad)** y **Lado a lado**.
- **Arquitectura modular y CI:**
  - Lógica de [src/App.jsx](src/App.jsx) extraída en hooks (`src/hooks/useWorkspaceLoader.js`, `useFeedbackPersistence.js`, `useAutoRefresh.js`, `useKeyboardShortcuts.js`).
  - Pipeline de integración continua en `.github/workflows/ci.yml` ejecutando `npm run build` y `npm run test:all` (Node + Python + Playwright Chromium E2E).

---

## Desarrollo (React.js + CSS3 + Vite)

Requiere Node.js 18+ (y Python 3.9+ para tests del helper):

```powershell
npm install        # Instalar dependencias de desarrollo (solo devs)
npm run dev        # Servidor local de desarrollo con HMR
npm run build      # Compila dist/ y genera comparador.html autocontenido
npm test           # Tests unitarios e integración (Node.js)
npm run test:py    # Tests unittest de review_round_helper.py (Python)
npm run test:e2e   # Tests E2E en navegador real Chrome/Edge (playwright-core)
npm run test:all   # Ejecuta las tres suites
```

Los usuarios finales **no** necesitan Node.js ni `node_modules/`: solo necesitan `comparador.html`.
