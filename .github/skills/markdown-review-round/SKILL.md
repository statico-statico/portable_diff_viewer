---
name: markdown-review-round
description: Execute a formal multi-user Markdown review round using the workspace's antes/, despues/, and feedback/*.json files: collect open comments and suggested changes, rotate versions in place (despues/ -> antes/) or dry-run to despues_2/, apply agreed edits without fabricating answers to open questions, and emit feedback/feedback_ai_assistant.json with threaded replies leaving resolutions open for human sign-off.
---

# Markdown Formal Review Round Workflow

Use this skill when acting as the AI editor in a formal document review round driven by `comparador.html` and `feedback/*.json`.

> **Note:** This `.github/` folder is for repository operators and AI assistants only. Business reviewers work strictly with `comparador.html`, `antes/`, `despues/`, and `feedback/*.json` (and `FolderLoader` automatically ignores `.github/`).

## Core Principles

1. **`comparador.html` is read-only on documents.** Only the AI assistant or coordinator edits Markdown files in `despues/` (or `despues_2/`).
2. **Respect human sign-off (`resolutions`).** Write threaded replies (`parentId`) in `feedback/feedback_ai_assistant.json` explaining each change, and leave `resolutions` empty (`{}`) so human reviewers verify the new diff in the next round and click **✓ Resolver**.
3. **Never hallucinate answers to open questions.** For comments categorized as `question` (`DUDA`) that lack a human answer in the thread, do not invent policy/business rules — document the open question in your summary for human decision.
4. **Preserve clean diffs.** Do not reformat untouched sections, headings, or Markdown tables outside the scope of open feedback.

---

## Helper Script

Use `.github/skills/markdown-review-round/scripts/review_round_helper.py` (Python 3 standard library only, no third-party dependencies):

- `export`: merges all `feedback/*.json` files (applying `deletedIds` tombstones and timestamp-merged `resolutions`) and outputs open threads grouped by file and severity (`md` or `json`).
- `rotate`: rotates `despues/` → `antes/` in place by default (optionally archiving `antes/` first), or copies `despues/` → `despues_2/` when `--dry-run` is passed.
- `apply-suggestions`: deterministically applies unambiguous `suggestion.originalText` -> `proposedText` replacements in `despues/` or `despues_2/` (supports `--dry-run`, `--include-resolved`, and `--format json|md`).
- `write-ai-feedback`: writes `feedback/feedback_ai_assistant.json` (`schemaVersion: "1.2"`, `origin: "ai"`, optional `--round N`) linking replies by `parentId` to parent metadata while keeping `resolutions: {}`.

### Optional Local MCP Server (`review_round_mcp.py`)

For MCP-capable agents (Claude Code, Cursor, Antigravity), `.github/skills/markdown-review-round/scripts/review_round_mcp.py` exposes 5 stdio JSON-RPC tools over the same workspace guards (`list_open_threads`, `get_file_diff`, `apply_suggestions`, `reply_thread`, `rotate_round`):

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

---

## Step-by-Step Round Execution

### 1. Collect Open Feedback
If the user did not paste a `🤖 Exportar para IA` pack directly, run:

```powershell
python .github/skills/markdown-review-round/scripts/review_round_helper.py export --root . --format md
```

(Or `--format json` for structured parsing.)

Review every open thread (`blocker`, `question`, `suggestion`), including:
- `suggestion.originalText` → `suggestion.proposedText` when a reviewer used **✏️ Proponer cambio**
- `anchor.quote` / `anchor.exactText` / `anchor.sectionHeading`
- All chronological replies in the thread (a later human reply may refine or override the original note).

### 2. Rotate Version Folders
**Default (in-place round rotation):**

```powershell
python .github/skills/markdown-review-round/scripts/review_round_helper.py rotate --root . --archive historial
```

This archives the previous `antes/` under `historial/ronda_YYYYMMDD_HHMMSS/` (omit `--archive` if Git tracks history instead) and copies the current `despues/` into `antes/`, leaving `despues/` ready for your new revision edits.

**Optional Dry-Run mode (non-destructive preview in `despues_2/`):**

```powershell
python .github/skills/markdown-review-round/scripts/review_round_helper.py rotate --root . --dry-run
```

In dry-run mode, `antes/` and `despues/` stay untouched and all edits go into `despues_2/`.

### 3. Apply Document Revisions
Optionally apply unambiguous literal suggestions deterministically first (preview with `--dry-run`):

```powershell
python .github/skills/markdown-review-round/scripts/review_round_helper.py apply-suggestions --root . --target despues --dry-run
python .github/skills/markdown-review-round/scripts/review_round_helper.py apply-suggestions --root . --target despues
```

Then edit any remaining threads inside `despues/` (or `despues_2/` in dry-run):
- Prioritize **BLOQUEANTE (`blocker`)** and **SUGERENCIA (`suggestion`)** threads.
- When `suggestion.proposedText` is provided and consistent with thread replies, apply that exact wording.
- Skip or flag **DUDA (`question`)** threads that still require a human policy or business answer.
- Preserve existing line-ending style and surrounding Markdown structure so `comparador.html` produces crisp diffs and `CommentRelocator` anchors accurately onto the new text.

### 4. Write AI Replies (`feedback/feedback_ai_assistant.json`)
Prepare a JSON file (e.g., in system temp or scratch, not left inside `feedback/`) mapping addressed `commentId`s to clear replies explaining what changed (or what decision is pending for a `question`):

```json
[
  {
    "parentId": "cmt_sample_maria_2",
    "text": "Aplicado en la nueva versión: añadida la fila de Soporte Técnico con 23 días base. Por favor revisa y marca como Resuelto si es correcto."
  }
]
```

Then run:

```powershell
python .github/skills/markdown-review-round/scripts/review_round_helper.py write-ai-feedback --root . --replies-json path/to/replies.json --round 2
```

This creates/updates `feedback/feedback_ai_assistant.json` with `"schemaVersion": "1.2"`, `"origin": "ai"`, optional `"round"`, and `"resolutions": {}`.

### 5. Verify
1. If inside the `comparador.html` repository, run the build check and automated test suites:
   ```powershell
   node scripts/build.mjs --check
   node --test tests/comparador.test.mjs
   python tests/review_round_helper.test.py -v
   ```
2. Report clearly to the user:
   - Which files and threads were updated (with file paths and line references).
   - Which `question` threads remain open for human input.
   - How to inspect the new round in `comparador.html` (direct folder open in default mode, or *Opciones avanzadas* with `ANTES = despues/`, `DESPUÉS = despues_2/`, `FEEDBACK = feedback/` in dry-run mode).
