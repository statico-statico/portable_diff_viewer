# Flujo multi-iteración con IA, CLI y MCP

Este documento describe cómo automatizar rondas de revisión asistidas por IA respetando las dos reglas de oro del sistema:
1. **`comparador.html` nunca modifica los documentos Markdown.** Solo un editor humano o un asistente IA edita archivos dentro de la nueva iteración `iteracion_{N+1}/`.
2. **La firma de cierre es siempre humana.** Ningún comando automático marca `resolutions` como `resolved`: `feedback_carryover.json` y `feedback_ai_assistant.json` siempre se escriben con `resolutions: {}`.

---

## 1. Ciclo completo de una iteración

```mermaid
flowchart LR
    A["1. Revisión humana (iteracion_N)"] --> B["2. export (--include-base-open)"]
    B --> C["3. new-iteration (iteracion_{N+1})"]
    C --> D["4. apply-suggestions + edición IA"]
    D --> E["5. release-iteration"]
    E --> F["6. Verificación humana en comparador.html"]
    F -->|"Bloqueantes o dudas"| A
    F -->|"Sin bloqueantes"| G["7. Aprobada (iteration.json)"]
```

### ¿Qué resuelve `release-iteration` / `reanchor-feedback`?
1. **Cadena de más de 2 iteraciones (`1 → 2 → 3 → 4`):** aunque un hilo naciera en `iteracion_1` y no se tocara en `iteracion_2`, `reanchor-feedback` pliega la cadena completa (`include_chain=True`) respetando ediciones, eliminaciones y resoluciones posteriores.
2. **Renombrados históricos transitivos:** si un archivo pasó de `protocolo-teletrabajo.md` a `politicas/normativa-trabajo-remoto.md` en una iteración previa y un comentario aún apunta a la ruta antigua, el recálculo lo reubica automáticamente en la ruta nueva y registra `carryOver.renamedFrom`.
3. **Iteraciones autosuficientes:** al escribir `iteracion_{N+1}/feedback/feedback_carryover.json`, la nueva iteración ya contiene sus hilos abiertos reubicados — funciona incluso al abrirla sin iteración base o al compartir un snapshot parcial.
4. **Banner de verificación conservado:** si Python actualizara `anchor.exactText` sin más, el navegador pensaría que el texto nunca cambió. El bloque `carryOver` preserva el estado calculado (`fuzzy`, `projected`, `on_deleted`, `section_fallback`, `relocated`), de modo que `comparador.html` clava el hilo en la línea nueva **y** sigue mostrando el banner **`✨ Texto actualizado — listo para verificar`**.

---

## 2. Estados de reubicación (`carryOver.status`)

| Estado | Significado | Comportamiento en `comparador.html` |
| --- | --- | --- |
| `exact` | La línea coincide exactamente en la misma posición. | Se muestra sin banner de cambio. |
| `relocated` | Texto idéntico movido a otra línea o reubicado por cita (`quote`). | Se muestra en la nueva línea con nota de movimiento. |
| `fuzzy` | Línea editada con similitud de palabras ≥ `0.50`. | Se coloca en la línea nueva y activa banner **`✨ Listo para verificar`**. |
| `projected` | Línea reemplazada proyectada a través del diff (`difflib`). | Se coloca en la línea nueva y activa banner **`✨ Listo para verificar`**. |
| `section_fallback` | Párrafo reescrito; reanclado al encabezado Markdown más cercano. | Se coloca en el encabezado y activa banner **`✨ Listo para verificar`**. |
| `on_deleted` | Línea eliminada en la nueva iteración. | Activa banner de eliminación (y en modo solo-base se mueve a *desactualizados*). |
| `outdated` | No se encontró ancla ni encabezado equivalente. | Aparece en la barra superior de comentarios desactualizados. |
| `file` | Comentario general a nivel de archivo. | Se mantiene a nivel de archivo (actualizando ruta si fue renombrado). |

> **Idempotencia y no duplicación:** al volver a ejecutar `reanchor-feedback` sobre el mismo par `N → N+1`, el script excluye el `feedback_carryover.json` previo al evaluar el estado destino. En `comparador.html`, los comentarios con `inheritedFrom` se excluyen de la exportación `onlyCurrentAuthor` salvo que el revisor los edite o resuelva.

---

## 3. Referencia CLI (`review_round_helper.py`)

Ubicación: `.github/skills/markdown-review-round/scripts/review_round_helper.py` (solo librería estándar de Python 3.9+).

### 1) Listar iteraciones (`list-iterations`)
```powershell
python .github/skills/markdown-review-round/scripts/review_round_helper.py list-iterations --project proyectos/documentacion-corporativa --format md
```

### 2) Exportar hilos abiertos (`export`)
```powershell
python .github/skills/markdown-review-round/scripts/review_round_helper.py export --project proyectos/documentacion-corporativa --include-base-open --format md
```
Opciones útiles: `--iteration`, `--include-resolved`, `--include-approvals`, `--no-protocol`, `--format md|json`, `--out`.

### 3) Crear la siguiente iteración (`new-iteration`)
```powershell
python .github/skills/markdown-review-round/scripts/review_round_helper.py new-iteration --project proyectos/documentacion-corporativa --status draft --prev-status changes_requested --title "Iteración 4 · Ajustes finales" --by "Asistente IA"
```
Copia los documentos de `--from` (por defecto la última iteración) excluyendo `feedback/` e `iteration.json`.

### 4) Aplicar sugerencias literales (`apply-suggestions`)
```powershell
python .github/skills/markdown-review-round/scripts/review_round_helper.py apply-suggestions --project proyectos/documentacion-corporativa --iteration iteracion_4 --include-base-open --dry-run
python .github/skills/markdown-review-round/scripts/review_round_helper.py apply-suggestions --project proyectos/documentacion-corporativa --iteration iteracion_4 --include-base-open
```
Aplica únicamente reemplazos `suggestion.originalText → proposedText` inequívocos (reportando `overlap`, `ambiguous`, `not_found`, `unsafe_path` o hilos sin propuesta literal).

### 5) Escribir respuestas IA (`write-ai-feedback`)
```powershell
python .github/skills/markdown-review-round/scripts/review_round_helper.py write-ai-feedback --project proyectos/documentacion-corporativa --iteration iteracion_4 --round 4 --replies-json replies.json
```
Escribe `feedback_ai_assistant.json` con `origin: "ai"`, `round: 4` y `resolutions: {}`.

### 6) Recalcular anclas y carry-over (`reanchor-feedback`)
```powershell
python .github/skills/markdown-review-round/scripts/review_round_helper.py reanchor-feedback --project proyectos/documentacion-corporativa --from iteracion_3 --to iteracion_4 --dry-run --format md
python .github/skills/markdown-review-round/scripts/review_round_helper.py reanchor-feedback --project proyectos/documentacion-corporativa --from iteracion_3 --to iteracion_4 --format json
```
Opciones: `--from`, `--to`, `--no-chain` (ignora iteraciones previas a `--from`), `--dry-run`, `--filename` (por defecto `feedback_carryover.json`), `--format md|json`.

### 7) Release atómico (`release-iteration`)
Combina en un solo paso: `reanchor-feedback` + respuestas IA opcionales (`--replies-json`) + actualización de `iteration.json` (`--status`, `--prev-status`, `--title`, `--description`):
```powershell
python .github/skills/markdown-review-round/scripts/review_round_helper.py release-iteration --project proyectos/documentacion-corporativa --from iteracion_3 --to iteracion_4 --replies-json replies.json --status in_review --prev-status archived --title "Iteración 4 · Ajustes finales" --by "Asistente IA"
```
Soporta `--dry-run` y devuelve un resumen consolidado (*hilos arrastrados, listos para verificar, bloqueantes abiertos, renombrados y respuestas IA escritas*).

### 8) Actualizar estado (`set-status`)
```powershell
python .github/skills/markdown-review-round/scripts/review_round_helper.py set-status --project proyectos/documentacion-corporativa --iteration iteracion_4 --status approved --by "Coordinador"
```

---

## 4. Servidor MCP local (`review_round_mcp.py`)

Servidor stdio **JSON-RPC 2.0** sin dependencias externas (`Python 3.9+`) compatible con Claude Code, Cursor, Antigravity y Codex:

```json
{
  "mcpServers": {
    "markdown-review-round": {
      "command": "python",
      "args": [".github/skills/markdown-review-round/scripts/review_round_mcp.py"]
    }
  }
}
```

### Herramientas expuestas (9)

| Herramienta | Propósito |
| --- | --- |
| `list_iterations` | Lista las iteraciones del proyecto con estado, docs e hilos abiertos. |
| `list_open_threads` | Exporta hilos abiertos agrupados por archivo (`include_base_open=true` por defecto). |
| `get_file_diff` | Devuelve el `unified diff` de un archivo entre dos iteraciones. |
| `apply_suggestions` | Aplica deterministamente sugerencias literales en la iteración destino. |
| `reply_thread` | Escribe respuestas IA (`origin: "ai"`, `resolutions: {}`) en `feedback_ai_assistant.json`. |
| `new_iteration` | Crea `iteracion_{N+1}/` copiando docs sin `feedback/`. |
| `set_iteration_status` | Actualiza `status`, `title` y `description` en `iteration.json`. |
| `reanchor_feedback` | Recalcula anclas/renombrados y genera `feedback_carryover.json`. |
| `release_iteration` | Orquesta carry-over + respuestas IA + estados de iteración en un solo paso. |

---

## 5. Formatos de exportación desde la UI (`🤖 Exportar para IA`)

Desde el drawer de **Comentarios** o el modal **📊 Resumen**, puedes copiar o descargar el contexto para un agente IA en cuatro formatos:
- **Markdown (`.md`):** prompt legible con severidad, citas, propuestas y protocolo opcional.
- **JSON estructurado (`.json`):** ideal para scripts o integraciones.
- **Unified Diff (`.diff`):** parche estándar `--- a/...` / `+++ b/...` compatible con renombrados.
- **CriticMarkup (`.critic.md`):** cambios `{~~antes~>después~~}` / `{++alta++}` / `{--baja--}` y anotaciones `{>>Autor [CAT]: ...<<}`.
