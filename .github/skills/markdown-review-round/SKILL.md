---
name: markdown-review-round
description: Execute an iteration-based multi-user Markdown review workflow using project folders (iteracion_1/, iteracion_2/, ..., iteration.json, feedback/*.json): inspect iteration status, export open feedback threads, create the next iteration with new-iteration, apply agreed edits without fabricating answers to open questions, and emit iteracion_N/feedback/feedback_ai_assistant.json leaving resolutions open for human sign-off.
---

# Markdown Iteration Review Workflow (v2.0)

Use this skill when acting as the AI editor for a project managed with `comparador.html` v2.0 (`proyectos/<proyecto>/iteracion_1/`, `iteracion_2/`, ...).

> **Note:** `.github/` is for repository operators and AI assistants only. Business reviewers work strictly with `comparador.html` and the `proyectos/` folders (`ProjectLoader` ignores `.github/`, `src/`, `dist/`, `node_modules/`, `tests/`, and `scripts/`).

## Core Principles

1. **`comparador.html` is read-only on documents.** Only the AI assistant or coordinator edits Markdown files inside the new iteration folder.
2. **Never overwrite historical iterations.** Always create `iteracion_{N+1}/` via `new-iteration` instead of mutating closed/reviewed iterations.
3. **Respect human sign-off (`resolutions`).** Write threaded replies (`parentId`) in `<nueva_iteracion>/feedback/feedback_ai_assistant.json` explaining each change and keep `resolutions: {}`.
4. **Never hallucinate answers to open questions.** For `question` (`DUDA`) threads lacking human answers, flag them in your summary for human decision.
5. **Preserve clean diffs.** Keep untouched sections, headings, and tables unchanged so `comparador.html` highlights only meaningful edits.

---

## Helper Script

Use `.github/skills/markdown-review-round/scripts/review_round_helper.py` (Python 3 standard library only):

- `list-iterations`: lists all iterations with status, doc count, and open/total threads.
- `export`: exports open threads from `--iteration` (default: latest) and optionally `--include-base-open` for carried-over threads from the previous iteration.
- `apply-suggestions`: deterministically applies unambiguous literal `suggestion.originalText` → `proposedText` replacements inside `--iteration` (supports `--include-base-open`, `--dry-run`, `--include-resolved`, `--format json|md`).
- `new-iteration`: creates `iteracion_{N+1}/` copying documents (excluding `feedback/` and `iteration.json`) from `--from` (default: latest), creates `iteration.json`, and optionally updates `--prev-status`.
- `set-status`: updates `status` (`draft | in_review | changes_requested | approved | archived`), `title`, and `description` in `iteration.json`.
- `write-ai-feedback`: creates/updates `iteracion_N/feedback/feedback_ai_assistant.json` (`schemaVersion: "1.2"`, `origin: "ai"`, `--round N`, `resolutions: {}`), resolving `parentId` against both the target iteration and the previous iteration.
- `reanchor-feedback`: recalculates anchors and file renames for all open threads across the iteration chain (`iteracion_1..N`) into `iteracion_{N+1}/feedback/feedback_carryover.json` (`resolutions: {}`, preserving original IDs and adding `carryOver` metadata so `comparador.html` keeps the verification banner).
- `release-iteration`: atomic release orchestrator combining `reanchor-feedback`, optional `feedback_ai_assistant.json` replies (`--replies-json`), and `iteration.json` status updates (`--status`, `--prev-status`, `--title`, `--description`).

### Optional Local MCP Server (`review_round_mcp.py`)

For MCP-capable agents (Claude Code, Cursor, Antigravity, Codex), `.github/skills/markdown-review-round/scripts/review_round_mcp.py` exposes 9 stdio JSON-RPC tools over the same workspace guards (`list_iterations`, `list_open_threads`, `get_file_diff`, `apply_suggestions`, `reply_thread`, `new_iteration`, `set_iteration_status`, `reanchor_feedback`, `release_iteration`):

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

## Step-by-Step Workflow

### 1. Inspect Project Iterations
```powershell
python .github/skills/markdown-review-round/scripts/review_round_helper.py list-iterations --project proyectos/documentacion-corporativa
```

### 2. Export Open Feedback
```powershell
python .github/skills/markdown-review-round/scripts/review_round_helper.py export --project proyectos/documentacion-corporativa --include-base-open --format md
```

### 3. Create the Next Iteration
```powershell
python .github/skills/markdown-review-round/scripts/review_round_helper.py new-iteration --project proyectos/documentacion-corporativa --status in_review --prev-status changes_requested --title "Iteración 4 · Ajustes finales" --by "Asistente IA"
```

### 4. Apply Document Revisions
Optionally apply unambiguous literal suggestions deterministically first:
```powershell
python .github/skills/markdown-review-round/scripts/review_round_helper.py apply-suggestions --project proyectos/documentacion-corporativa --iteration iteracion_4 --include-base-open --dry-run
python .github/skills/markdown-review-round/scripts/review_round_helper.py apply-suggestions --project proyectos/documentacion-corporativa --iteration iteracion_4 --include-base-open
```
Then edit remaining Markdown files inside the newly created `iteracion_{N+1}/`:
- Prioritize **BLOQUEANTE (`blocker`)** and **SUGERENCIA (`suggestion`)** threads.
- Apply `suggestion.proposedText` verbatim when consistent with thread replies.
- Skip/flag **DUDA (`question`)** threads awaiting human input.

### 5. Write AI Replies / Release Iteration
Either write AI replies separately:
```powershell
python .github/skills/markdown-review-round/scripts/review_round_helper.py write-ai-feedback --project proyectos/documentacion-corporativa --iteration iteracion_4 --round 4 --replies-json path/to/replies.json
```
Or run the full release step (re-anchors open threads into `feedback_carryover.json`, writes AI replies, and updates iteration statuses):
```powershell
python .github/skills/markdown-review-round/scripts/review_round_helper.py release-iteration --project proyectos/documentacion-corporativa --from iteracion_3 --to iteracion_4 --replies-json path/to/replies.json --status in_review --prev-status archived --title "Iteración 4 · Ajustes finales"
```
To recalculate carried-over anchors standalone (supports `--dry-run` and `--no-chain`):
```powershell
python .github/skills/markdown-review-round/scripts/review_round_helper.py reanchor-feedback --project proyectos/documentacion-corporativa --from iteracion_3 --to iteracion_4 --dry-run
```

### 6. Verify
Run the automated test suite if inside the repository:
```powershell
npm test
```
Then summarize the new iteration, applied changes, pending `question` threads, and how to inspect the diff in `comparador.html`.
