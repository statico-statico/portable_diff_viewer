# Comparador Portable de Markdown (v2.0)

Herramienta construida con **React.js + CSS3** que se compila en un **único archivo HTML autocontenido** (`comparador.html`) para revisar cambios entre **proyectos e iteraciones** (`iteracion_1/`, `iteracion_2/`, ...) al estilo `git diff`, sin instalar nada, sin Git y sin conexión a internet.

---

## Documentación

| Guía | Contenido |
| --- | --- |
| [docs/README.md](docs/README.md) | Índice completo de documentación organizado por rol. |
| [docs/guia-usuario.md](docs/guia-usuario.md) | Uso de `comparador.html`, vistas visuales, comparador de imágenes, comentarios, atajos (`?`), `Ctrl+S` y snapshots HTML. |
| [docs/flujo-iteraciones-ia.md](docs/flujo-iteraciones-ia.md) | Flujo multi-iteración con IA, recálculo de anclas (`feedback_carryover.json`), los 8 subcomandos CLI y las 9 herramientas MCP. |
| [docs/formatos-y-esquemas.md](docs/formatos-y-esquemas.md) | Estructura de `proyectos/`, reglas de nombrado y esquemas JSON (`project.json`, `iteration.json`, `feedback_*.json`, `carryOver`, snapshot v2.0). |
| [docs/arquitectura-y-desarrollo.md](docs/arquitectura-y-desarrollo.md) | Arquitectura (`src/core/`, `src/hooks/`), build single-file, seguridad (CWE-79/400/1236), pruebas y CI. |
| [.github/skills/markdown-review-round/SKILL.md](.github/skills/markdown-review-round/SKILL.md) | Skill operativa para asistentes IA. |

---

## Estructura del repositorio

```text
portable_diff_analycer/
├── comparador.html              <- Herramienta compilada autocontenida (doble clic)
├── abrir_comparador.cmd         <- Lanzador opcional Windows (detecta %USERNAME%)
├── docs/                        <- Guías detalladas (usuario, IA/CLI/MCP, esquemas, arquitectura)
├── proyectos/                   <- Proyectos e iteraciones de ejemplo (showcase)
│   ├── documentacion-corporativa/
│   │   ├── project.json
│   │   ├── iteracion_1/         <- Base (incluye guía Markdown, imágenes y archivo renombrado)
│   │   ├── iteracion_2/         <- Cambios + feedback humano e IA
│   │   └── iteracion_3/         <- Ajustes finales + respuesta IA con procedencia
│   └── lanzamiento-producto/
├── src/
│   ├── core/                    <- Motores puros (DiffEngine, MarkdownVisualDiff, ProjectLoader...)
│   ├── hooks/                   <- useWorkspaceLoader, useFeedbackPersistence, useAutoRefresh, useKeyboardShortcuts
│   ├── components/              <- Componentes UI React
│   ├── styles/                  <- Sistema CSS3 modular (claro/oscuro)
│   └── utils/
├── scripts/assemble-html.mjs    <- Ensambla dist/ en comparador.html único
├── tests/                       <- Suites Node (21), Python unittest (10) y E2E Playwright (6)
└── .github/
    ├── workflows/ci.yml         <- CI en GitHub Actions (build + test:all)
    └── skills/markdown-review-round/
        ├── SKILL.md
        └── scripts/
            ├── review_round_helper.py   <- CLI de iteraciones (stdlib Python 3.9+)
            └── review_round_mcp.py      <- Servidor MCP local stdio JSON-RPC (9 tools)
```

> **Autodetección inteligente:** puedes abrir tanto la carpeta raíz `proyectos/` como la carpeta de un proyecto concreto, o usar los modos rápidos (**Revisar 1 archivo** / **Comparar 2 archivos**). **No hay fallback a la antigua estructura `antes/` + `despues/`.**

---

## Inicio rápido (usuarios de negocio)

1. Haz doble clic en **`comparador.html`** (o en **`abrir_comparador.cmd`** en Windows).
2. Pulsa **"Seleccionar carpeta"** o arrastra `proyectos/` o un proyecto concreto.
3. Por defecto se abre la **última iteración** comparada contra la anterior (`N-1 → N`), con selector libre de par y modo **lectura base** si solo hay una iteración.
4. Revisa en **Visual Markdown** (*Control de cambios* / *Vista final limpia*, TOC `H1–H4`, alertas corporativas, comparador de imágenes por cortina), **Lado a lado** o **Unificado**.
5. Comenta, gestiona estados (`iteration.json`), guarda con **`Ctrl / ⌘ + S`** (con botón **`↻ Reintentar`** si falla disco), pulsa **`?`** para ver atajos o exporta un **Snapshot HTML v2.0** con **`📦 Exportar HTML`**.

Consulta los detalles completos en [docs/guia-usuario.md](docs/guia-usuario.md).

---

## Flujo con Asistente IA (CLI y MCP)

Desde `.github/skills/markdown-review-round/scripts/`:
- **CLI (`review_round_helper.py`):** `list-iterations`, `export`, `new-iteration`, `apply-suggestions`, `write-ai-feedback`, **`reanchor-feedback`**, **`release-iteration`** y `set-status`.
- **MCP (`review_round_mcp.py`):** 9 herramientas stdio JSON-RPC 2.0 sobre los mismos guards de seguridad.
- **Carry-over recalculado (`feedback_carryover.json`):** arrastra hilos abiertos a través de cadenas `1 → 2 → ... → N` y renombrados históricos manteniendo `resolutions: {}` y el banner de verificación humana en `comparador.html`.

Guía completa y ejemplos en [docs/flujo-iteraciones-ia.md](docs/flujo-iteraciones-ia.md).

---

## Capacidades principales

- **Visual Markdown y Diff:** orden canónico Myers (`delete` antes que `insert`), diff inline enriquecido, tabla diff para Frontmatter YAML, listas anidadas, diff línea a línea en bloques de código, alertas `[!NOTE]`–`[!CAUTION]`, TOC `H1–H4`, vista final limpia y detección de renombrados.
- **Comparador de imágenes:** modos **Cortina (slider)**, **Superposición (opacidad)** y **Lado a lado**.
- **Gobernanza y colaboración:** Gate de aprobación ante bloqueantes, auto-refresco (`feedback/`, `iteration.json` y nuevas `iteracion_*`), badges `🤖 IA` / `Ronda N`, verificación de hilos heredados, evolución de archivo, acta ejecutiva de proyecto y gestión de `project.json` (`+ Nuevo proyecto`).
- **Exportaciones avanzadas:** Markdown, JSON, **Unified Diff (`.diff`)**, **CriticMarkup (`.critic.md`)**, CSV seguro (CWE-1236) y Snapshots HTML v2.0.
- **Resiliencia:** borradores locales recuperables por `proyecto::iteración`, `Ctrl / ⌘ + S`, reintento de guardado y `beforeunload`.

---

## Desarrollo y testing

Requiere Node.js 18+ (y Python 3.9+ para tests del helper/MCP):

```powershell
npm install        # Instalar dependencias de desarrollo (solo devs)
npm run dev        # Servidor local de desarrollo con HMR
npm run build      # Compila dist/ y genera comparador.html autocontenido
npm test           # Tests unitarios e integración (Node.js)
npm run test:py    # Tests unittest CLI + MCP (Python)
npm run test:e2e   # Tests E2E en navegador real Chrome/Edge (playwright-core)
npm run test:all   # Ejecuta las tres suites
```

Los usuarios finales **no** necesitan Node.js ni `node_modules/`: solo necesitan `comparador.html`.
