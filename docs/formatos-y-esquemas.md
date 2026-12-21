# Formatos de carpeta y esquemas JSON

Referencia exacta de la estructura en disco y de los esquemas JSON que consumen y producen `comparador.html` v2.0, `review_round_helper.py` y `review_round_mcp.py`.

---

## 1. Estructura de carpetas en disco

```text
proyectos/                         # También se acepta "projects/"
└── documentacion-corporativa/     # Slug del proyecto
    ├── project.json               # Opcional: metadatos del proyecto (v2.0)
    ├── iteracion_1/               # Iteración base
    │   ├── iteration.json         # Opcional: estado, título, notas (v2.0)
    │   ├── politica-vacaciones.md
    │   ├── guias/
    │   │   └── guia-capacidades-markdown.md
    │   └── img/
    │       └── flujo-vacaciones.png
    ├── iteracion_2/
    │   ├── iteration.json
    │   ├── politica-vacaciones.md
    │   ├── politicas/
    │   │   └── normativa-trabajo-remoto.md
    │   └── feedback/              # También: comentarios/, comments/, reviews/
    │       ├── feedback_maria_lopez.json
    │       ├── feedback_carlos_ruiz.json
    │       ├── feedback_elena_torres.json
    │       └── feedback_asistente_ia.json
    └── iteracion_3/
        ├── iteration.json
        ├── politica-vacaciones.md
        └── feedback/
            ├── feedback_carryover.json     # Generado por reanchor-feedback / release-iteration
            └── feedback_ai_assistant.json  # Respuestas IA (origin: "ai", round: 3)
```

### Reglas de autodetección
- **Nombres de iteración reconocidos** (`IterationModel` y `review_round_helper.py`): `iteracion_1`, `iteración_2`, `iteration_3`, `iter-4`, `ronda_5`, `round_6`, `v7` (ordenados de forma numérica natural).
- **Alias de carpeta de feedback:** `feedback/`, `comentarios/`, `comments/`, `reviews/`.
- **Carpetas ignoradas por `ProjectLoader`:** `.git`, `.github`, `node_modules`, `dist`, `src`, `tests`, `scripts` y archivos binarios no imagen.
- **Rechazo legacy:** la antigua estructura `antes/` + `despues/` no tiene fallback y muestra error guía.

---

## 2. `project.json` (`schemaVersion: "2.0"`)

```json
{
  "schemaVersion": "2.0",
  "name": "Documentación Corporativa 2026",
  "description": "Políticas internas, guías operativas y normativa de trabajo remoto.",
  "createdAt": "2026-12-01T09:00:00.000Z",
  "updatedAt": "2026-12-15T12:00:00.000Z",
  "updatedBy": "Coordinación"
}
```

---

## 3. `iteration.json` (`schemaVersion: "2.0"`)

Valores válidos de `status`: `draft` | `in_review` | `changes_requested` | `approved` | `archived`.

```json
{
  "schemaVersion": "2.0",
  "id": "iteracion_3",
  "number": 3,
  "title": "Iteración 3 · Ajuste final",
  "status": "in_review",
  "description": "Incorpora validación diaria automática y respuestas IA.",
  "createdAt": "2026-12-15T10:00:00.000Z",
  "updatedAt": "2026-12-15T12:00:00.000Z",
  "updatedBy": "Asistente IA"
}
```

---

## 4. `feedback_<usuario>.json` (`schemaVersion: "1.2"`)

Cada revisor escribe su propio archivo para evitar conflictos entre personas.

```json
{
  "schemaVersion": "1.2",
  "exportedAt": "2026-12-15T09:15:00.000Z",
  "reviewer": "Elena Torres",
  "reportMeta": {
    "title": "Revisión Documentación Corporativa 2026"
  },
  "summary": {
    "totalFiles": 7,
    "reviewedFiles": 1,
    "totalComments": 1,
    "byCategory": { "suggestion": 1, "question": 0, "blocker": 0, "approval": 0 }
  },
  "reviewedPaths": ["politicas/normativa-trabajo-remoto.md"],
  "deletedIds": [],
  "resolutions": {},
  "comments": [
    {
      "id": "cmt_sample_elena_1",
      "parentId": null,
      "file": "guias/guia-capacidades-markdown.md",
      "scope": "line",
      "side": "after",
      "lineNumber": 19,
      "blockIndex": null,
      "excerpt": "> Todos los documentos publicados...",
      "anchor": {
        "lineNumber": 19,
        "side": "after",
        "exactText": "> Todos los documentos publicados...",
        "contextBefore": "> [!NOTE]",
        "contextAfter": "",
        "sectionHeading": "### 1.1 Avisos de entorno",
        "quote": { "exact": "semanal", "prefix": "validación ", "suffix": " de enlaces." }
      },
      "suggestion": {
        "originalText": "validación semanal de enlaces.",
        "proposedText": "validación diaria automática de enlaces."
      },
      "category": "suggestion",
      "origin": "human",
      "author": "Elena Torres",
      "text": "Conviene elevar la cadencia de semanal a diaria automática.",
      "createdAt": "2026-12-15T08:40:00.000Z",
      "updatedAt": "2026-12-15T08:40:00.000Z"
    }
  ]
}
```

### Campos de procedencia en `feedback_ai_assistant.json`
Las respuestas generadas por IA incluyen `category: "reply"`, `origin: "ai"`, `round: <N>` y mantienen `resolutions: {}`:

```json
{
  "id": "cmt_sample_ai_iter3_1",
  "parentId": "cmt_sample_maria_2",
  "category": "reply",
  "author": "Asistente IA",
  "origin": "ai",
  "round": 3,
  "text": "Actualizado en iteracion_3: revisa la nueva tabla y marca como Resuelto."
}
```

---

## 5. `feedback_carryover.json` (generado en el release)

Generado por `reanchor-feedback` o `release-iteration`. Mantiene el mismo `id` original, `resolutions: {}` y añade `inheritedFrom` y `carryOver`:

```json
{
  "id": "cmt_sample_elena_4",
  "parentId": null,
  "file": "politicas/normativa-trabajo-remoto.md",
  "scope": "line",
  "side": "after",
  "lineNumber": 14,
  "inheritedFrom": "iteracion_2",
  "carryOver": {
    "fromIteration": "iteracion_2",
    "firstIteration": "iteracion_2",
    "status": "relocated",
    "note": "archivo renombrado desde protocolo-teletrabajo.md",
    "previousFile": "protocolo-teletrabajo.md",
    "previousLine": 14,
    "previousExcerpt": "Podrán acogerse al modelo híbrido...",
    "renamedFrom": "protocolo-teletrabajo.md"
  },
  "category": "question",
  "origin": "human",
  "author": "Elena Torres",
  "text": "Al mover el documento a politicas/, ¿la reducción a 3 meses aplica también a periodos de prueba?"
}
```

---

## 6. Snapshot HTML embebido (`#embedded-diff-data`, `schemaVersion: "2.0"`)

Al exportar con **📦 Exportar HTML**, `SnapshotExporter` incrusta un JSON escapado dentro de `<script id="embedded-diff-data" type="application/json">...</script>`:

```json
{
  "schemaVersion": "2.0",
  "generatedAt": "2026-12-21T19:00:00.000Z",
  "reportMeta": { "title": "Documentación Corporativa — Iteración 3", "note": "" },
  "selectedBaseId": "iteracion_2",
  "selectedTargetId": "iteracion_3",
  "project": {
    "id": "documentacion-corporativa",
    "name": "Documentación Corporativa 2026",
    "meta": { "schemaVersion": "2.0" },
    "sharedAssets": {},
    "iterations": [
      {
        "id": "iteracion_2",
        "number": 2,
        "meta": { "id": "iteracion_2", "number": 2, "title": "Iteración 2", "status": "changes_requested" },
        "textMap": { "politica-vacaciones.md": "..." },
        "assets": { "img/flujo-vacaciones.png": "data:image/png;base64,..." },
        "feedbackJsonEntries": [{ "filename": "feedback_elena_torres.json", "rawText": "{...}" }]
      }
    ]
  }
}
```
