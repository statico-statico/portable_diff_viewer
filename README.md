# Comparador Portable de Markdown

Herramienta **100% autocontenida en un único archivo HTML** (`comparador.html`) para revisar cambios entre carpetas de documentos Markdown (`antes/` y `despues/`) al estilo `git diff`, sin instalar nada, sin Git y sin conexión a internet.

Pensada para **equipos de negocio**, con soporte para comentarios colaborativos multi-usuario en formato JSON.

---

## Estructura de la carpeta de revisión

```text
portable_diff_analycer/
├── comparador.html          <- Herramienta autocontenida (doble clic para abrir)
├── abrir_comparador.cmd     <- Lanzador opcional Windows (detecta %USERNAME%)
├── abrir_comparador.command <- Lanzador opcional macOS (detecta $USER)
├── src/                     <- Código fuente modular (HTML/CSS/JS)
├── scripts/build.mjs        <- Compilador sin dependencias hacia comparador.html
├── antes/                   <- Documentos originales (v1)
├── despues/                 <- Documentos actualizados (v2)
├── despues_2/               <- Muestra opcional Ronda 2 (v3, para probar con Opciones avanzadas)
├── feedback/                <- Comentarios en JSON (1 archivo por revisor, opcional)
└── tests/                   <- Tests automatizados (Node.js y Python)
```

---

## Guía rápida para usuarios de negocio

1. **Abrir la herramienta**
   - Haz doble clic en **`comparador.html`** (o en **`abrir_comparador.cmd`** en Windows para que aparezca tu usuario automáticamente).
2. **Cargar la carpeta única (o archivos sueltos)**
   - Haz clic en **"Abrir carpeta de revisión"** (o arrastra la carpeta completa sobre la pantalla).
   - Se cargarán automáticamente `antes/`, `despues/` y todos los ficheros `.json` que existan dentro de `feedback/`.
   - También puedes revisar **1 archivo suelto o una carpeta sin `antes/`** (**Modo borrador v1**), o usar **📄↔📄 Comparar 2 archivos** directamente desde la pantalla inicial.
3. **Revisar los cambios**
   - **Visual Markdown:** muestra el documento con formato (títulos, listas anidadas, frontmatter YAML, callouts `> [!NOTE]`, bloques de código con diff por líneas, tablas e **imágenes incrustadas** por ruta relativa con comparativa visual Antes/Después y ampliación al hacer clic), índice de secciones desplegable (**📑 Índice**) y submodo **Control de cambios / Vista final limpia** (puedes ver todas estas capacidades juntas en el archivo de muestra `guias/guia-capacidades-markdown.md` y un renombrado/movido en `politicas/normativa-trabajo-remoto.md`).
   - **Lado a lado / Unificado:** vista técnica tipo Git con líneas `+` en verde, `-` en rojo y resaltado por palabra. Detecta automáticamente archivos **renombrados o movidos**.
   - Por defecto se muestran solo archivos `.md` / `.markdown`. Activa **"Incluir otros textos"** en la barra superior si quieres ver también `.txt`, `.csv`, `.json`, etc.
4. **Comentar, proponer cambios, responder y resolver hilos**
   - **Selección inline (Visual Markdown):** subraya cualquier frase directamente sobre el documento para abrir el menú flotante (**💬 Comentar selección** o **✏️ Proponer cambio**).
   - También puedes hacer clic en **💬 Comentar bloque** (en Visual Markdown), en el botón **`+`** al pasar el ratón por una línea, o en **💬 Comentar archivo**.
   - Activa **✏️ Proponer cambio** dentro de cualquier comentario para redactar la redacción alternativa exacta y ver su comparativa palabra a palabra (los revisores pueden copiarla; `comparador.html` mantiene los documentos siempre en solo lectura).
   - Elige una categoría (`Sugerencia`, `Duda`, `Bloqueante`, `Aprobado`). Usa **💬↑ / 💬↓** (`Alt+Shift+↑/↓`) para saltar entre comentarios pendientes.
   - Puedes **↩ Responder** a cualquier comentario (incluso de otro compañero) y marcar hilos como **✓ Resuelto** / **↺ Reabrir** sin modificar los JSON de los demás. Las respuestas emitidas por asistentes IA muestran el distintivo **🤖 IA** y aviso de verificación pendiente.
   - Si en una **Ronda 2** actualizas o rotas los documentos (`despues/` → `antes/` y nueva versión en `despues/`), el comparador **reubica y proyecta automáticamente** los comentarios de la ronda anterior a su nueva línea, cita o sección.
   - Usa **🤖 Exportar para IA** (en el panel de comentarios o en el modal de resumen) para copiar o descargar hilos en formato Markdown/JSON para IA, **CriticMarkup** (`.critic.md`) o **Unified Diff** (`.diff`).
   - Marca la casilla **Revisado** cuando termines cada archivo.
5. **Guardar tu feedback (`Ctrl+S`) y refresco automático**
   - Haz clic en **💾 Guardar feedback** (o pulsa `Ctrl+S` / `Cmd+S`).
   - Si abriste la carpeta en Chrome o Edge con permiso de escritura, el archivo estable **`feedback_<tu_usuario>.json`** se guardará o actualizará **directamente dentro de la carpeta `feedback/`** (sin crear duplicados por fecha y sin pisar los archivos de otros compañeros; además sigue siendo compatible con archivos antiguos que lleven fecha). Si el archivo está bloqueado (p. ej. por OneDrive/SharePoint), se mostrará el motivo junto con un botón **↻ Reintentar guardado en carpeta** tras descargar copia local.
   - Los borradores en `localStorage` quedan aislados automáticamente por paquete de revisión.
   - Junto a **🔄 Refrescar** dispones del selector **Auto (30 s por defecto, editable entre 5 y 3600 s)** para comprobar y cargar automáticamente comentarios nuevos que otros revisores guarden en `feedback/` (p. ej. en carpetas sincronizadas de SharePoint/OneDrive), mostrando avisos abajo a la izquierda cuando se activa o incorpora novedades.
   - En otros navegadores se descargará el `.json` para que lo copies en `feedback/` o lo envíes por correo/Teams.
   - Si intentas cerrar o recargar la página con comentarios sin guardar en JSON, el navegador mostrará una **advertencia de seguridad**.

### Cómo probar Ronda 2 (reubicación de comentarios con `despues_2/`)

1. En la pantalla inicial, abre **"Opciones avanzadas: elegir las carpetas antes/, despues/ y feedback/ por separado"**.
2. Selecciona o arrastra:
   - **Carpeta ANTES:** `despues/`
   - **Carpeta DESPUÉS:** `despues_2/`
   - **Carpeta FEEDBACK (opcional):** `feedback/`
3. Pulsa **Comparar carpetas seleccionadas** para ver cómo los comentarios de muestra se reubican automáticamente (`fuzzy`, `relocated`, `projected` y `on_deleted`).

---

## Compartir un informe de 1 solo clic (Snapshot HTML)

Si quieres enviar los cambios a alguien para que ni siquiera tenga que seleccionar una carpeta:

1. Carga la carpeta en `comparador.html`.
2. Pulsa **📦 Exportar HTML**.
3. Indica un título, una nota opcional y si deseas incluir los comentarios actuales.
4. Comparte el archivo `informe_cambios_YYYY-MM-DD.html` descargado: el destinatario solo tendrá que hacer **doble clic** para ver todo al instante.

---

### Flujo con Asistente IA (operadores del repositorio)

En [.github/skills/markdown-review-round/SKILL.md](.github/skills/markdown-review-round/SKILL.md) se documenta la skill, el CLI en Python (`review_round_helper.py` con `export`, `rotate`, `apply-suggestions` y `write-ai-feedback` con procedencia `origin: "ai"`) y el servidor **MCP local** por stdio (`review_round_mcp.py`, sin dependencias externas) para conectar Claude Code, Cursor o Antigravity directamente a la carpeta de revisión. La carpeta `.github/` no se reparte a usuarios de negocio y `comparador.html` la ignora automáticamente.

---

## Desarrollo modular y tests automatizados

Los cambios de código se editan en `src/` (`template.html`, `styles.css`, `src/js/*.js`) y se compilan en el entregable único `comparador.html`. Requiere Node.js y Python 3.9+ (sin dependencias ni `npm install`):

```powershell
node scripts/build.mjs
node scripts/build.mjs --check
node --test tests/comparador.test.mjs
python tests/review_round_helper.test.py -v
```
