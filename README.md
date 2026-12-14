# Comparador Portable de Markdown

Herramienta **100% autocontenida en un único archivo HTML** (`comparador.html`) para revisar cambios entre carpetas de documentos Markdown (`antes/` y `despues/`) al estilo `git diff`, sin instalar nada, sin Git y sin conexión a internet.

Pensada para **equipos de negocio**, con soporte para comentarios colaborativos multi-usuario en formato JSON.

---

## Estructura de la carpeta de revisión

```text
portable_diff_analycer/
├── comparador.html          <- Herramienta completa (doble clic para abrir)
├── abrir_comparador.cmd     <- Lanzador opcional Windows (detecta %USERNAME%)
├── antes/                   <- Documentos originales
├── despues/                 <- Documentos actualizados
├── feedback/                <- Comentarios en JSON (1 archivo por revisor, opcional)
└── tests/                   <- Tests automatizados (Node.js)
```

---

## Guía rápida para usuarios de negocio

1. **Abrir la herramienta**
   - Haz doble clic en **`comparador.html`** (o en **`abrir_comparador.cmd`** en Windows para que aparezca tu usuario automáticamente).
2. **Cargar la carpeta única**
   - Haz clic en **"Abrir carpeta de revisión"** (o arrastra la carpeta completa sobre la pantalla).
   - Se cargarán automáticamente `antes/`, `despues/` y todos los ficheros `.json` que existan dentro de `feedback/`.
3. **Revisar los cambios**
   - **Visual Markdown:** muestra el documento con formato (títulos, listas, tablas) y los cambios resaltados como control de cambios.
   - **Lado a lado / Unificado:** vista técnica tipo Git con líneas `+` en verde, `-` en rojo y resaltado por palabra.
   - Por defecto se muestran solo archivos `.md` / `.markdown`. Activa **"Incluir otros textos"** en la barra superior si quieres ver también `.txt`, `.csv`, `.json`, etc.
4. **Comentar y dar feedback**
   - Haz clic en **💬 Comentar bloque** (en Visual Markdown), en el botón **`+`** al pasar el ratón por una línea, o en **💬 Comentar archivo**.
   - Elige una categoría (`Sugerencia`, `Duda`, `Bloqueante`, `Aprobado`).
   - Marca la casilla **Revisado** cuando termines cada archivo.
5. **Guardar tu feedback**
   - Haz clic en **💾 Guardar feedback**.
   - Si abriste la carpeta en Chrome o Edge con permiso de escritura, el archivo `feedback_<tu_usuario>_YYYY-MM-DD.json` se guardará **directamente dentro de la carpeta `feedback/`** (sin pisar los archivos de otros compañeros).
   - En otros navegadores se descargará el `.json` para que lo copies en `feedback/` o lo envíes por correo/Teams.
   - Si intentas cerrar o recargar la página con comentarios sin guardar en JSON, el navegador mostrará una **advertencia de seguridad**.

---

## Compartir un informe de 1 solo clic (Snapshot HTML)

Si quieres enviar los cambios a alguien para que ni siquiera tenga que seleccionar una carpeta:

1. Carga la carpeta en `comparador.html`.
2. Pulsa **📦 Exportar HTML**.
3. Indica un título, una nota opcional y si deseas incluir los comentarios actuales.
4. Comparte el archivo `informe_cambios_YYYY-MM-DD.html` descargado: el destinatario solo tendrá que hacer **doble clic** para ver todo al instante.

---

## Tests automatizados

Requiere Node.js (sin dependencias ni `npm install`):

```powershell
node --test tests/comparador.test.mjs
```
