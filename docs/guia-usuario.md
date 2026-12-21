# Guía de usuario (`comparador.html`)

Esta guía explica cómo revisar documentación Markdown por **proyectos e iteraciones** usando únicamente `comparador.html`, sin instalar dependencias, sin Git y sin conexión a internet.

---

## 1. Abrir la herramienta y cargar documentos

1. Haz doble clic en **`comparador.html`** (o en **`abrir_comparador.cmd`** en Windows para pre-rellenar tu nombre de usuario desde `%USERNAME%`).
2. Introduce tu **nombre de revisor/a** (se recuerda en el navegador y se usa en tus archivos `feedback_<usuario>.json` y metadatos `updatedBy`).
3. Elige cómo cargar contenido:
   - **Carpeta de varios proyectos (`proyectos/`):** abre la galería de proyectos con tarjetas, estado de la última iteración, botón **`+ Nuevo proyecto`** y acceso al **Resumen ejecutivo**.
   - **Carpeta de un único proyecto:** entra directamente a sus iteraciones.
   - **Arrastrar y soltar** una carpeta sobre el área principal.
   - **Modos rápidos sin preparar carpetas:**
     - **`📄 Revisar 1 archivo (.md)`:** abre un archivo suelto en modo lectura/anotación.
     - **`📄↔📄 Comparar 2 archivos`:** compara dos archivos sueltos (*Antes* vs *Después*).

> **Sin fallback legacy:** la versión v2.0 requiere estructura de iteraciones (`iteracion_1/`, `iteracion_2/`, ...). Las carpetas antiguas `antes/` + `despues/` se rechazan con un mensaje guía.

> **Permisos de lectura/escritura:** en **Chrome / Edge** (`showDirectoryPicker`), `comparador.html` puede guardar directamente en `feedback/`, actualizar `iteration.json` / `project.json` y activar el auto-refresco. En otros navegadores funciona en modo compatible descargando el JSON para copiarlo manualmente.

---

## 2. Trabajar con proyectos e iteraciones

- **Inicio en la última iteración:** al abrir un proyecto se selecciona automáticamente la última iteración comparada contra la anterior (`N-1 → N`).
- **Modo lectura base:** si el proyecto solo tiene `iteracion_1/` o seleccionas *Sin base*, los documentos se muestran limpios sin sombreado verde artificial.
- **Comparar cualquier par:** la barra superior permite elegir libremente `Base` e `Iteración` objetivo (por ejemplo `iteracion_1 → iteracion_3`).
- **Estado de la iteración (`iteration.json`):** selector rápido en la barra:
  - `✏️ Borrador` (`draft`)
  - `🔍 En revisión` (`in_review`)
  - `🟠 Cambios solicitados` (`changes_requested`)
  - `✅ Aprobada` (`approved`)
  - `📦 Archivada` (`archived`)
- **Gate de aprobación:** si intentas pasar la iteración a `✅ Aprobada` mientras quedan comentarios **Bloqueantes** abiertos, aparece un modal de confirmación permitiendo revisarlos uno a uno o forzar la aprobación explícitamente.
- **Historial y edición (`ℹ Iteración`):** edita título, estado y notas de la iteración y consulta la línea temporal completa del proyecto.
- **Evolución del archivo y Resumen ejecutivo:**
  - En la cabecera de cada archivo verás la tira **`Evolución:`** con su estado en cada iteración (`Base`, `A`, `M`, `R`, `D`, `=`, `—`).
  - El botón **`📈 Proyecto`** abre el resumen ejecutivo multi-iteración exportable a **acta Markdown**.
- **Gestión de `project.json`:** desde la galería o el resumen ejecutivo puedes editar nombre/descripción o crear nuevos proyectos con **`+ Nuevo proyecto`** (cuando hay acceso directo a disco).

---

## 3. Modos de visualización

### Visual Markdown (por defecto)
Renderiza los documentos como documento final enriquecido:
- **Conmutador *Control de cambios* / *Vista final limpia*:** alterna entre el diff visual y la lectura limpia sin marcas ni bloques eliminados.
- **Índice navegable (TOC `H1–H4`):** desplegable con puntos de secciones modificadas y contadores de comentarios/bloqueantes abiertos.
- **Diff inline enriquecido:** conserva `**negrita**`, `*cursiva*`, `` `código` ``, `~~tachado~~` y enlaces sanitizados dentro de inserciones/eliminaciones.
- **Frontmatter YAML:** tabla diff clave/valor para metadatos en cabecera (`---`).
- **Listas anidadas y multilínea** (con soporte de checkboxes `[x]` / `[ ]`).
- **Bloques de código:** muestran la etiqueta de lenguaje y diff línea a línea (`.is-add` / `.is-del`).
- **Alertas corporativas:** `> [!NOTE]`, `> [!TIP]`, `> [!IMPORTANT]`, `> [!WARNING]` y `> [!CAUTION]`.
- **Detección automática de renombrados:** muestra `ruta_antigua → ruta_nueva` (insignia `R` / `Renombrado`) conservando los comentarios del archivo original.

### Lado a lado y Unificado
- Vistas de código línea a línea (ideales para archivos no Markdown o para inspeccionar espacios/caracteres exactos).
- Alternancia **`Completo`** / **`Solo cambios`** (colapsa bloques sin cambios en hunks expandibles).
- Opciones **`Ignorar espacios`** e **`Incluir otros textos`**.

### Comparador interactivo de imágenes
Cuando una imagen o diagrama cambia entre dos iteraciones, aparece una cuadrícula comparativa con pista visual. Haz clic sobre la imagen para abrir el comparador con tres modos:
- **Cortina (slider):** arrastra directamente con ratón/táctil o usa el deslizador `0–100%` y los botones rápidos `0% / 50% / 100%`.
- **Superposición:** controla la opacidad de la versión actual sobre la base.
- **Lado a lado:** ambas versiones en paralelo a gran tamaño.

---

## 4. Comentarios, hilos heredados y verificación

- **Ámbitos:** comentario general del archivo, de línea (Split/Unificado), de bloque (Visual) o **cita en línea** (selecciona un fragmento de texto en Visual Markdown para *Comentar selección* o *Proponer cambio*).
- **Categorías:** `Sugerencia`, `Duda`, `Bloqueante`, `Aprobado` y respuestas en hilo.
- **Hilos heredados y carry-over (`🔗 iteracion_N`):**
  - El botón **`🔗 Hilos base (N)`** reubica automáticamente los hilos abiertos de la iteración base sobre la nueva iteración sin ensuciar tus cambios.
  - Si la iteración ya incluye un **`feedback_carryover.json`** generado por Python (`reanchor-feedback` / `release-iteration`), los hilos llegan ya recalculados y sin duplicarse incluso en modo lectura base.
  - Cuando el texto original fue modificado o proyectado (`fuzzy`, `projected`, `on_deleted`, `section_fallback`), aparece el banner **`✨ Texto actualizado en esta iteración — listo para verificar`** con acceso rápido a **`✓ Marcar resuelto`**.
- **Procedencia IA (`🤖 IA` / `Ronda N`):** distingue las respuestas generadas por un asistente IA y muestra el aviso de respuesta IA pendiente de verificación humana hasta que un revisor resuelva el hilo.
- **Drawer de comentarios y filtros:** filtra por autor, categoría, solo míos o solo pendientes; copia resumen Markdown o abre **🤖 Exportar para IA** (`Markdown`, `JSON`, `Unified Diff .diff`, `CriticMarkup .critic.md`).

---

## 5. Guardado, borradores, auto-refresco y snapshots

- **Guardado (`💾 Guardar feedback` o `Ctrl / ⌘ + S`):**
  - Guarda tu propio archivo `<iteracion>/feedback/feedback_<usuario>.json` sin sobrescribir el de otros revisores y excluyendo hilos heredados no editados.
  - Si falla la escritura en disco (ej. permiso revocado), descarga automáticamente una copia de respaldo local, muestra una alerta y habilita el botón **`↻ Reintentar`** en la barra superior.
- **Borradores recuperables:** si cierras la pestaña con cambios sin guardar, al reabrir la misma `(proyecto, iteración)` puedes restaurar o descartar el borrador local. Además hay aviso `beforeunload`.
- **Auto-refresco (30 s por defecto, configurable entre `5–3600 s`):** se pausa cuando la pestaña está oculta y vigila tres cosas en disco:
  1. Nuevos o actualizados `feedback/*.json`.
  2. Cambios de estado/título en `iteration.json`.
  3. Nuevas carpetas `iteracion_{N+1}/` (con botón directo para abrirlas).
- **Snapshot HTML autocontenido (`📦 Exportar HTML`):** genera un único `.html` con los documentos, imágenes y comentarios incrustados (opcionalmente incluyendo **todas las iteraciones del proyecto** para navegar por el historial sin carpetas).

---

## 6. Atajos de teclado

Pulsa **`?`** (o el botón **`⌨️`** en la barra superior) en cualquier momento para ver la guía rápida:

| Atajo | Acción |
| --- | --- |
| `Alt + ↑ / ↓` | Cambio anterior / siguiente en el archivo |
| `Alt + Shift + ↑ / ↓` | Comentario abierto anterior / siguiente (`💬↑` / `💬↓`) |
| `Ctrl / ⌘ + S` | Guardar feedback de la iteración actual |
| `Ctrl / ⌘ + Shift + F` | Buscar texto en todos los documentos |
| `?` | Abrir / cerrar modal de atajos |
| `Esc` | Cerrar modales, selector o popover activo |
