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

## Desarrollo (React.js + CSS3 + Vite)

Requiere Node.js 18+:

```powershell
npm install      # Instalar dependencias de desarrollo (solo devs)
npm run dev      # Servidor local de desarrollo con HMR
npm run build    # Compila dist/ y genera comparador.html autocontenido
npm test         # Ejecuta la suite automatizada en Node.js
```

Los usuarios finales **no** necesitan Node.js ni `node_modules/`: solo necesitan `comparador.html`.
