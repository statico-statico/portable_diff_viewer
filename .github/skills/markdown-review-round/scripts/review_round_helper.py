#!/usr/bin/env python3
"""Helper CLI for iteration-based Markdown review rounds with comparador.html v2.0.

Standard library only (Python 3.9+).
Subcommands (operating on a project folder containing iteracion_1/, iteracion_2/, ...):
  list-iterations    List all iterations in natural numeric order with status and counts.
  export             Export open feedback threads from an iteration (optionally + previous open threads).
  new-iteration      Create iteracion_{N+1}/ copying docs from --from (default: latest) and writing iteration.json.
  set-status         Update status/title/description in iteracion_N/iteration.json.
  write-ai-feedback  Write iteracion_N/feedback/feedback_ai_assistant.json (schema 1.2, resolutions={}).
"""

from __future__ import annotations

import argparse
import datetime as _dt
import difflib
import json
import os
import re
import shutil
import stat
import sys
import unicodedata
from pathlib import Path
from typing import Any

SEVERITY_RANK = {
    "blocker": 0,
    "question": 1,
    "suggestion": 2,
    "approval": 3,
}

SEVERITY_TAG = {
    "blocker": "BLOQUEANTE",
    "question": "DUDA",
    "suggestion": "SUGERENCIA",
    "approval": "APROBADO",
}

ITERATION_STATUSES = ("draft", "in_review", "changes_requested", "approved", "archived")
ITERATION_STATUS_LABELS = {
    "draft": "Borrador",
    "in_review": "En revisión",
    "changes_requested": "Cambios solicitados",
    "approved": "Aprobada",
    "archived": "Archivada",
}

ITER_RE = re.compile(r"^(?:iteracion|iteration|iter|ronda|round|v)[_\-\s]?(\d+)(?:[_\-\s]+(.+))?$", re.IGNORECASE)
FEEDBACK_ALIASES = {"feedback", "comentarios", "comments", "reviews"}
MD_EXTENSIONS = {".md", ".markdown", ".mdx"}
BINARY_EXTENSIONS = {
    ".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".ico", ".bmp",
    ".pdf", ".zip", ".tar", ".gz", ".woff", ".woff2", ".ttf", ".otf",
}
DEFAULT_CARRYOVER_FILENAME = "feedback_carryover.json"


def _configure_stdio() -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8")
            except Exception:
                pass


def _utc_iso_now() -> str:
    return _dt.datetime.now(_dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def _strip_accents_lower(s: str) -> str:
    nfd = unicodedata.normalize("NFD", str(s or ""))
    return "".join(ch for ch in nfd if unicodedata.category(ch) != "Mn").lower().strip()


def _is_symlink_or_junction(path: Path) -> bool:
    if os.path.islink(path):
        return True
    isjunction = getattr(os.path, "isjunction", None)
    if callable(isjunction) and isjunction(path):
        return True
    try:
        st = os.lstat(path)
    except OSError:
        return False
    if stat.S_ISLNK(st.st_mode):
        return True
    file_attrs = getattr(st, "st_file_attributes", 0)
    reparse_flag = getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0x400)
    return bool(file_attrs & reparse_flag)


def _assert_no_symlinks_in_tree(root_dir: Path) -> None:
    if _is_symlink_or_junction(root_dir):
        raise ValueError(f"Se rechazó el enlace simbólico o junction: '{root_dir}'.")
    for cur_root, dirs, files in os.walk(root_dir, followlinks=False):
        cur_path = Path(cur_root)
        for d in dirs:
            dp = cur_path / d
            if _is_symlink_or_junction(dp):
                raise ValueError(f"Se rechazó la carpeta enlazada: '{dp}'.")
        for f in files:
            fp = cur_path / f
            if _is_symlink_or_junction(fp):
                raise ValueError(f"Se rechazó el archivo enlazado: '{fp}'.")


def _is_within_dir(base_dir: Path, candidate: Path) -> bool:
    try:
        candidate.resolve().relative_to(base_dir.resolve())
        return True
    except ValueError:
        return False


def _parse_iteration_name(name: str) -> int | None:
    m = ITER_RE.match(_strip_accents_lower(name))
    return int(m.group(1)) if m else None


def _discover_iterations(project_dir: Path) -> list[dict[str, Any]]:
    if not project_dir.is_dir() or _is_symlink_or_junction(project_dir):
        return []
    found: list[dict[str, Any]] = []
    for entry in project_dir.iterdir():
        if not entry.is_dir() or _is_symlink_or_junction(entry):
            continue
        num = _parse_iteration_name(entry.name)
        if num is None:
            continue
        meta = _read_iteration_meta(entry, num)
        found.append({"id": entry.name, "number": meta["number"], "path": entry, "meta": meta})
    found.sort(key=lambda it: (it["number"], it["id"].lower()))
    return found


def _read_iteration_meta(iter_dir: Path, fallback_num: int) -> dict[str, Any]:
    meta_path = iter_dir / "iteration.json"
    obj: dict[str, Any] = {}
    if meta_path.is_file() and not _is_symlink_or_junction(meta_path):
        try:
            loaded = json.loads(meta_path.read_text(encoding="utf-8-sig"))
            if isinstance(loaded, dict):
                obj = loaded
        except Exception:
            obj = {}
    num = obj.get("number")
    final_num = int(num) if isinstance(num, int) and num > 0 else fallback_num
    status = str(obj.get("status") or "in_review")
    if status not in ITERATION_STATUSES:
        status = "in_review"
    title = str(obj.get("title") or "").strip() or f"Iteración {final_num}"
    return {
        "schemaVersion": "2.0",
        "id": str(obj.get("id") or iter_dir.name),
        "number": final_num,
        "title": title,
        "status": status,
        "description": str(obj.get("description") or ""),
        "createdAt": str(obj.get("createdAt") or ""),
        "updatedAt": str(obj.get("updatedAt") or ""),
        "updatedBy": str(obj.get("updatedBy") or ""),
    }


def _write_iteration_meta(iter_dir: Path, meta: dict[str, Any]) -> Path:
    out_file = iter_dir / "iteration.json"
    if _is_symlink_or_junction(out_file) or not _is_within_dir(iter_dir, out_file):
        raise ValueError(f"Ruta no permitida para iteration.json: '{out_file}'.")
    out_file.write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return out_file


def _find_feedback_dir(iter_dir: Path) -> Path | None:
    if not iter_dir.is_dir() or _is_symlink_or_junction(iter_dir):
        return None
    for entry in iter_dir.iterdir():
        if entry.is_dir() and not _is_symlink_or_junction(entry):
            if _strip_accents_lower(entry.name) in FEEDBACK_ALIASES:
                return entry
    return None


def _count_docs(iter_dir: Path) -> int:
    count = 0
    for cur_root, dirs, files in os.walk(iter_dir, followlinks=False):
        cur_path = Path(cur_root)
        dirs[:] = [
            d for d in sorted(dirs)
            if not _is_symlink_or_junction(cur_path / d)
            and not (cur_path == iter_dir and _strip_accents_lower(d) in FEEDBACK_ALIASES)
            and d.lower() not in {".git", ".github", "__pycache__"}
        ]
        for fname in files:
            if cur_path == iter_dir and fname.lower() == "iteration.json":
                continue
            fp = cur_path / fname
            if not _is_symlink_or_junction(fp):
                count += 1
    return count


def _infer_origin(explicit_origin: Any, author: str) -> str:
    if explicit_origin in ("ai", "human"):
        return str(explicit_origin)
    low = str(author or "").strip().lower()
    if low.startswith(("asistente ia", "ai assistant", "claude", "copilot", "cursor", "codex", "antigravity")):
        return "ai"
    return "human"


def _normalize_round(raw: Any) -> int | None:
    if isinstance(raw, int) and not isinstance(raw, bool) and raw >= 1:
        return raw
    return None


def _load_merged_feedback(
    feedback_dir: Path | None,
    *,
    exclude_filenames: set[str] | None = None,
) -> dict[str, Any]:
    comments_by_id: dict[str, dict[str, Any]] = {}
    resolutions: dict[str, dict[str, Any]] = {}
    deleted_ids: set[str] = set()
    reviewed_paths: set[str] = set()
    source_files: list[str] = []
    excluded_low = {n.lower() for n in (exclude_filenames or set())}

    if feedback_dir and feedback_dir.is_dir() and not _is_symlink_or_junction(feedback_dir):
        json_paths: list[Path] = []
        for cur_root, dirs, files in os.walk(feedback_dir, followlinks=False):
            cur_path = Path(cur_root)
            dirs[:] = sorted(d for d in dirs if not _is_symlink_or_junction(cur_path / d))
            for fname in sorted(files):
                if not fname.lower().endswith(".json"):
                    continue
                if fname.lower() in excluded_low:
                    continue
                fp = cur_path / fname
                if _is_symlink_or_junction(fp) or not _is_within_dir(feedback_dir, fp):
                    continue
                try:
                    st = os.lstat(fp)
                except OSError:
                    continue
                if stat.S_ISREG(st.st_mode):
                    json_paths.append(fp)

        for path in sorted(json_paths):
            try:
                data = json.loads(path.read_text(encoding="utf-8-sig"))
            except Exception:
                continue
            if not isinstance(data, dict) or not isinstance(data.get("comments"), list):
                continue

            source_files.append(path.relative_to(feedback_dir).as_posix())

            for did in data.get("deletedIds") or []:
                if isinstance(did, str):
                    deleted_ids.add(did)

            for rp in data.get("reviewedPaths") or []:
                if isinstance(rp, str):
                    reviewed_paths.add(rp)

            inc_res = data.get("resolutions")
            if isinstance(inc_res, dict):
                reviewer = str(data.get("reviewer") or "Anónimo")
                for cid, res_obj in inc_res.items():
                    if not isinstance(res_obj, dict):
                        continue
                    cur = resolutions.get(cid)
                    if cur is None or str(res_obj.get("at") or "") > str(cur.get("at") or ""):
                        resolutions[cid] = {
                            "status": "resolved" if res_obj.get("status") == "resolved" else "open",
                            "by": str(res_obj.get("by") or reviewer),
                            "at": str(res_obj.get("at") or _utc_iso_now()),
                            "note": str(res_obj.get("note") or ""),
                        }

            reviewer_default = str(data.get("reviewer") or "Anónimo")
            for inc in data["comments"]:
                if not isinstance(inc, dict) or not inc.get("id") or not isinstance(inc.get("text"), str):
                    continue
                cid = str(inc["id"])
                if cid in deleted_ids:
                    continue
                author_name = str(inc.get("author") or reviewer_default)
                norm = {
                    "id": cid,
                    "parentId": str(inc["parentId"]) if inc.get("parentId") else None,
                    "file": str(inc.get("file") or ""),
                    "scope": str(inc.get("scope") or "file"),
                    "side": inc.get("side"),
                    "lineNumber": inc.get("lineNumber") if isinstance(inc.get("lineNumber"), int) else None,
                    "blockIndex": inc.get("blockIndex") if isinstance(inc.get("blockIndex"), int) else None,
                    "excerpt": str(inc.get("excerpt") or "")[:180],
                    "anchor": inc.get("anchor") if isinstance(inc.get("anchor"), dict) else None,
                    "suggestion": inc.get("suggestion") if isinstance(inc.get("suggestion"), dict) else None,
                    "category": "reply" if inc.get("parentId") else str(inc.get("category") or "suggestion"),
                    "author": author_name,
                    "origin": _infer_origin(inc.get("origin"), author_name),
                    "round": _normalize_round(inc.get("round")),
                    "text": str(inc.get("text") or ""),
                    "createdAt": str(inc.get("createdAt") or ""),
                    "updatedAt": str(inc.get("updatedAt") or inc.get("createdAt") or ""),
                }
                if isinstance(inc.get("inheritedFrom"), str) and inc["inheritedFrom"].strip():
                    norm["inheritedFrom"] = inc["inheritedFrom"].strip()
                if isinstance(inc.get("carryOver"), dict):
                    norm["carryOver"] = dict(inc["carryOver"])
                existing = comments_by_id.get(cid)
                if existing is None:
                    comments_by_id[cid] = norm
                else:
                    ex_inh = bool(existing.get("inheritedFrom"))
                    nw_inh = bool(norm.get("inheritedFrom"))
                    if ex_inh and not nw_inh:
                        comments_by_id[cid] = norm
                    elif not ex_inh and nw_inh:
                        continue
                    elif (not existing.get("carryOver") and norm.get("carryOver")) or norm["updatedAt"] > existing["updatedAt"]:
                        comments_by_id[cid] = norm

    for did in deleted_ids:
        comments_by_id.pop(did, None)

    return {
        "commentsById": comments_by_id,
        "resolutions": resolutions,
        "deletedIds": sorted(deleted_ids),
        "reviewedPaths": sorted(reviewed_paths),
        "sourceFiles": source_files,
    }


def _merge_open_from_base(target_merged: dict[str, Any], base_merged: dict[str, Any], base_id: str) -> None:
    t_comments = target_merged["commentsById"]
    t_deleted = set(target_merged["deletedIds"])
    b_comments = base_merged["commentsById"]
    b_res = base_merged["resolutions"]

    open_root_ids = {
        cid for cid, cm in b_comments.items()
        if not cm.get("parentId") and b_res.get(cid, {}).get("status") != "resolved"
    }
    for cid, cm in b_comments.items():
        if cid in t_deleted or cid in t_comments:
            continue
        is_open_root = cid in open_root_ids
        is_reply_of_open = cm.get("parentId") in open_root_ids
        if is_open_root or is_reply_of_open:
            clone = dict(cm)
            clone["inheritedFrom"] = base_id
            t_comments[cid] = clone


def _resolve_iteration(iterations: list[dict[str, Any]], iter_arg: str | None) -> dict[str, Any]:
    if not iterations:
        raise ValueError("No se encontraron carpetas de iteración (ej. iteracion_1/) en el proyecto.")
    if not iter_arg:
        return iterations[-1]
    for it in iterations:
        if it["id"] == iter_arg:
            return it
    raise ValueError(f"No existe la iteración '{iter_arg}'. Disponibles: {', '.join(i['id'] for i in iterations)}")


def _copy_regular_file_no_follow(src_file: Path, dst_file: Path) -> None:
    if _is_symlink_or_junction(src_file):
        raise ValueError(f"Se rechazó el archivo enlazado: '{src_file}'.")
    st = os.lstat(src_file)
    if not stat.S_ISREG(st.st_mode):
        raise ValueError(f"Se rechazó una entrada que no es archivo regular: '{src_file}'.")

    o_nofollow = getattr(os, "O_NOFOLLOW", 0)
    flags = os.O_RDONLY | getattr(os, "O_BINARY", 0) | o_nofollow
    fd = os.open(src_file, flags)
    try:
        rf = os.fdopen(fd, "rb")
    except Exception:
        os.close(fd)
        raise
    with rf, open(dst_file, "wb") as wf:
        shutil.copyfileobj(rf, wf)
    shutil.copystat(src_file, dst_file, follow_symlinks=False)


def _copy_iteration_docs(src: Path, dst: Path) -> int:
    _assert_no_symlinks_in_tree(src)
    if _is_symlink_or_junction(dst):
        raise ValueError(f"Se rechazó el destino enlazado: '{dst}'.")
    dst.mkdir(parents=True, exist_ok=True)
    copied = 0
    for cur_root, dirs, files in os.walk(src, followlinks=False):
        cur_path = Path(cur_root)
        dirs[:] = [
            d for d in sorted(dirs)
            if not _is_symlink_or_junction(cur_path / d)
            and not (cur_path == src and _strip_accents_lower(d) in FEEDBACK_ALIASES)
            and d.lower() not in {".git", ".github", "__pycache__"}
        ]
        rel = cur_path.relative_to(src)
        target_dir = dst / rel
        target_dir.mkdir(parents=True, exist_ok=True)
        for d in dirs:
            (target_dir / d).mkdir(parents=True, exist_ok=True)
        for f in sorted(files):
            if cur_path == src and f.lower() == "iteration.json":
                continue
            sf = cur_path / f
            df = target_dir / f
            _copy_regular_file_no_follow(sf, df)
            copied += 1
    return copied


def _build_export_payload(
    merged: dict[str, Any],
    *,
    iteration_id: str,
    only_open: bool,
    include_approvals: bool,
) -> dict[str, Any]:
    comments_by_id: dict[str, dict[str, Any]] = merged["commentsById"]
    resolutions: dict[str, dict[str, Any]] = merged["resolutions"]

    replies_by_parent: dict[str, list[dict[str, Any]]] = {}
    for cm in comments_by_id.values():
        pid = cm.get("parentId")
        if pid:
            replies_by_parent.setdefault(pid, []).append(cm)
    for plist in replies_by_parent.values():
        plist.sort(key=lambda r: r.get("createdAt") or "")

    roots: list[dict[str, Any]] = []
    for cm in comments_by_id.values():
        if cm.get("parentId"):
            continue
        is_resolved = resolutions.get(cm["id"], {}).get("status") == "resolved"
        if only_open and is_resolved:
            continue
        if not include_approvals and cm.get("category") == "approval":
            continue
        roots.append(cm)

    by_file: dict[str, list[dict[str, Any]]] = {}
    for cm in roots:
        by_file.setdefault(cm.get("file") or "(sin archivo)", []).append(cm)

    structured_files = []
    for fp in sorted(by_file.keys()):
        items = sorted(by_file[fp], key=lambda c: (SEVERITY_RANK.get(c["category"], 9), c["lineNumber"] or 0))
        threads = []
        for c in items:
            anch = c.get("anchor") or {}
            quote = anch.get("quote") if isinstance(anch.get("quote"), dict) else None
            threads.append({
                "commentId": c["id"],
                "category": c["category"],
                "severity": SEVERITY_TAG.get(c["category"], c["category"].upper()),
                "resolved": resolutions.get(c["id"], {}).get("status") == "resolved",
                "inheritedFrom": c.get("inheritedFrom"),
                "author": c["author"],
                "origin": c.get("origin", "human"),
                "round": c.get("round"),
                "scope": c["scope"],
                "side": c["side"],
                "lineNumber": c["lineNumber"],
                "sectionHeading": anch.get("sectionHeading") or "",
                "exactText": anch.get("exactText") or c.get("excerpt") or "",
                "quote": quote,
                "contextBefore": anch.get("contextBefore") or "",
                "contextAfter": anch.get("contextAfter") or "",
                "text": c["text"],
                "suggestion": c.get("suggestion"),
                "replies": [
                    {
                        "id": rp["id"],
                        "author": rp["author"],
                        "origin": rp.get("origin", "human"),
                        "round": rp.get("round"),
                        "text": rp["text"],
                        "createdAt": rp["createdAt"],
                    }
                    for rp in replies_by_parent.get(c["id"], [])
                ],
            })
        structured_files.append({"file": fp, "threads": threads})

    return {
        "schemaVersion": "1.2",
        "generatedAt": _utc_iso_now(),
        "iteration": iteration_id,
        "onlyOpen": only_open,
        "includeApprovals": include_approvals,
        "totalThreads": len(roots),
        "sourceFeedbackFiles": merged["sourceFiles"],
        "files": structured_files,
    }


def _format_export_markdown(pack: dict[str, Any], include_protocol: bool) -> str:
    lines = [
        "# Paquete de Revisión para Asistente IA",
        "",
        f"**Iteración:** `{pack['iteration']}`",
        f"**Fecha:** {pack['generatedAt'][:10]}",
        f"**Hilos incluidos:** {pack['totalThreads']}" + (" (solo pendientes)" if pack["onlyOpen"] else " (todos)"),
        "",
    ]
    if include_protocol:
        lines.extend([
            "## Protocolo para el Asistente IA",
            "",
            f"1. Crea una nueva iteración con `new-iteration` partiendo de `{pack['iteration']}` y aplica allí los cambios de hilos **BLOQUEANTE** y **SUGERENCIA**.",
            "2. Cuando exista **Cambio propuesto (`originalText` -> `proposedText`)**, prioriza esa redacción salvo indicación contraria en el hilo.",
            "3. **No inventes respuestas** a los hilos **DUDA**: repórtalos para decisión humana.",
            "4. Escribe `<nueva_iteracion>/feedback/feedback_ai_assistant.json` (`schemaVersion: \"1.2\"`) con respuestas `parentId` sin marcar `resolutions` como `resolved`.",
            "",
        ])

    if not pack["files"]:
        lines.append("_No hay hilos pendientes que requieran acción._")
        return "\n".join(lines)

    for f_obj in pack["files"]:
        lines.extend([f"## 📄 `{f_obj['file']}`", ""])
        for th in f_obj["threads"]:
            loc = (
                f"Línea {th['lineNumber']}" + (" (base)" if th["side"] == "before" else "")
                if th["lineNumber"]
                else "Nivel archivo"
            )
            origin = f" · heredado de `{th['inheritedFrom']}`" if th.get("inheritedFrom") else ""
            lines.append(f"### [{th['severity']}] `{th['commentId']}` · {loc} · por **{th['author']}**{origin}")
            if th["sectionHeading"]:
                lines.append(f"- **Sección:** `{th['sectionHeading']}`")
            q = th.get("quote")
            if q and q.get("exact"):
                ctx = f" (contexto: `...{q.get('prefix', '')}[{q['exact']}]{q.get('suffix', '')}...`)" if (q.get("prefix") or q.get("suffix")) else ""
                lines.append(f"- **Texto seleccionado:** `\"{q['exact']}\"`{ctx}")
            elif th["exactText"]:
                lines.append(f"- **Línea de referencia:** `{th['exactText']}`")
            lines.append(f"- **Comentario:** {th['text']}")
            sug = th.get("suggestion")
            if sug and sug.get("proposedText"):
                lines.append("- **Cambio propuesto:**")
                lines.append(f"  - Original: `{sug.get('originalText', '')}`")
                lines.append(f"  - Propuesto: `{sug['proposedText']}`")
            if th["replies"]:
                lines.append("- **Respuestas en hilo:**")
                for rp in th["replies"]:
                    lines.append(f"  - **{rp['author']}:** {rp['text']}")
            lines.append("")
    return "\n".join(lines)


def cmd_list_iterations(args: argparse.Namespace) -> int:
    project_dir = Path(args.project).resolve()
    iterations = _discover_iterations(project_dir)
    rows = []
    for idx, it in enumerate(iterations):
        fb_dir = _find_feedback_dir(it["path"])
        merged = _load_merged_feedback(fb_dir)
        roots = [c for c in merged["commentsById"].values() if not c.get("parentId")]
        open_roots = [c for c in roots if merged["resolutions"].get(c["id"], {}).get("status") != "resolved"]
        rows.append({
            "id": it["id"],
            "number": it["number"],
            "title": it["meta"]["title"],
            "status": it["meta"]["status"],
            "statusLabel": ITERATION_STATUS_LABELS.get(it["meta"]["status"], it["meta"]["status"]),
            "isLatest": idx == len(iterations) - 1,
            "docsCount": _count_docs(it["path"]),
            "feedbackFiles": len(merged["sourceFiles"]),
            "openThreads": len(open_roots),
            "totalThreads": len(roots),
            "updatedAt": it["meta"]["updatedAt"],
        })

    if args.format == "json":
        print(json.dumps({"project": project_dir.name, "iterations": rows}, ensure_ascii=False, indent=2))
        return 0

    print(f"# Iteraciones de `{project_dir.name}`\n")
    if not rows:
        print("_No se encontraron iteraciones._")
        return 0
    print("| Iteración | Título | Estado | Docs | Hilos abiertos / total | Última |")
    print("| --- | --- | --- | --- | --- | --- |")
    for r in rows:
        star = "★" if r["isLatest"] else ""
        print(f"| `{r['id']}` | {r['title']} | {r['statusLabel']} | {r['docsCount']} | {r['openThreads']} / {r['totalThreads']} | {star} |")
    return 0


def cmd_export(args: argparse.Namespace) -> int:
    project_dir = Path(args.project).resolve()
    iterations = _discover_iterations(project_dir)
    target = _resolve_iteration(iterations, args.iteration)
    merged = _load_merged_feedback(_find_feedback_dir(target["path"]))

    if args.include_base_open:
        idx = next(i for i, x in enumerate(iterations) if x["id"] == target["id"])
        if idx > 0:
            prev = iterations[idx - 1]
            prev_merged = _load_merged_feedback(_find_feedback_dir(prev["path"]))
            _merge_open_from_base(merged, prev_merged, prev["id"])

    pack = _build_export_payload(
        merged,
        iteration_id=target["id"],
        only_open=not args.include_resolved,
        include_approvals=args.include_approvals,
    )
    output = json.dumps(pack, ensure_ascii=False, indent=2) if args.format == "json" else _format_export_markdown(pack, include_protocol=not args.no_protocol)

    if args.out:
        out_path = Path(args.out)
        if not out_path.is_absolute():
            out_path = project_dir / out_path
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(output + "\n", encoding="utf-8")
        print(f"Exportado ({pack['totalThreads']} hilos) en {out_path}")
    else:
        print(output)
    return 0


def cmd_new_iteration(args: argparse.Namespace) -> int:
    project_dir = Path(args.project).resolve()
    iterations = _discover_iterations(project_dir)
    source = _resolve_iteration(iterations, args.from_iteration)

    if args.status not in ITERATION_STATUSES:
        print(f"Error: estado inválido '{args.status}'. Válidos: {', '.join(ITERATION_STATUSES)}", file=sys.stderr)
        return 1

    next_num = max(it["number"] for it in iterations) + 1
    new_id = f"iteracion_{next_num}"
    new_dir = project_dir / new_id
    if new_dir.exists():
        print(f"Error: la carpeta '{new_dir}' ya existe.", file=sys.stderr)
        return 1

    try:
        copied = _copy_iteration_docs(source["path"], new_dir)
        (new_dir / "feedback").mkdir(parents=True, exist_ok=True)
        now = _utc_iso_now()
        meta = {
            "schemaVersion": "2.0",
            "id": new_id,
            "number": next_num,
            "title": (args.title or "").strip() or f"Iteración {next_num}",
            "status": args.status,
            "description": (args.description or "").strip(),
            "createdAt": now,
            "updatedAt": now,
            "updatedBy": (args.by or "Asistente IA").strip() or "Asistente IA",
        }
        _write_iteration_meta(new_dir, meta)

        if args.prev_status:
            if args.prev_status not in ITERATION_STATUSES:
                print(f"Aviso: --prev-status inválido '{args.prev_status}', se omite.", file=sys.stderr)
            else:
                prev_meta = dict(source["meta"])
                prev_meta["status"] = args.prev_status
                prev_meta["updatedAt"] = now
                prev_meta["updatedBy"] = meta["updatedBy"]
                _write_iteration_meta(source["path"], prev_meta)
    except ValueError as exc:
        print(f"Error de seguridad: {exc}", file=sys.stderr)
        return 1

    print(f"Creada {new_id}/ ({copied} docs copiados desde {source['id']}/, estado: {meta['status']}).")
    return 0


def cmd_set_status(args: argparse.Namespace) -> int:
    project_dir = Path(args.project).resolve()
    iterations = _discover_iterations(project_dir)
    target = _resolve_iteration(iterations, args.iteration)

    if args.status not in ITERATION_STATUSES:
        print(f"Error: estado inválido '{args.status}'. Válidos: {', '.join(ITERATION_STATUSES)}", file=sys.stderr)
        return 1

    meta = dict(target["meta"])
    meta["status"] = args.status
    if args.title is not None:
        meta["title"] = args.title.strip() or f"Iteración {target['number']}"
    if args.description is not None:
        meta["description"] = args.description.strip()
    meta["updatedAt"] = _utc_iso_now()
    meta["updatedBy"] = (args.by or meta.get("updatedBy") or "Coordinador").strip()

    try:
        out_path = _write_iteration_meta(target["path"], meta)
    except ValueError as exc:
        print(f"Error de seguridad: {exc}", file=sys.stderr)
        return 1

    print(f"Actualizado {out_path} -> estado '{meta['status']}' ({ITERATION_STATUS_LABELS[meta['status']]}).")
    return 0


def cmd_write_ai_feedback(args: argparse.Namespace) -> int:
    project_dir = Path(args.project).resolve()
    iterations = _discover_iterations(project_dir)
    target = _resolve_iteration(iterations, args.iteration)
    feedback_dir = target["path"] / "feedback"
    feedback_dir.mkdir(parents=True, exist_ok=True)

    replies_path = Path(args.replies_json)
    if not replies_path.is_absolute():
        replies_path = project_dir / replies_path
    raw_replies = json.loads(replies_path.read_text(encoding="utf-8-sig"))
    if isinstance(raw_replies, dict) and isinstance(raw_replies.get("replies"), list):
        reply_specs = raw_replies["replies"]
    elif isinstance(raw_replies, list):
        reply_specs = raw_replies
    else:
        print("Error: --replies-json debe ser una lista JSON o un objeto con clave 'replies'.", file=sys.stderr)
        return 1

    # Resolve parentIds against target iteration and previous iteration (for carried-over threads)
    merged = _load_merged_feedback(feedback_dir)
    idx = next(i for i, x in enumerate(iterations) if x["id"] == target["id"])
    if idx > 0:
        prev_merged = _load_merged_feedback(_find_feedback_dir(iterations[idx - 1]["path"]))
        _merge_open_from_base(merged, prev_merged, iterations[idx - 1]["id"])
    parents_by_id = merged["commentsById"]

    out_file = feedback_dir / args.filename
    if _is_symlink_or_junction(out_file) or not _is_within_dir(feedback_dir, out_file):
        print(f"Error: ruta de salida no permitida en feedback/: '{out_file}'.", file=sys.stderr)
        return 1

    existing_comments: list[dict[str, Any]] = []
    if out_file.is_file():
        try:
            old_data = json.loads(out_file.read_text(encoding="utf-8-sig"))
            if isinstance(old_data, dict) and isinstance(old_data.get("comments"), list):
                existing_comments = [c for c in old_data["comments"] if isinstance(c, dict) and c.get("id")]
        except Exception:
            existing_comments = []

    by_id: dict[str, dict[str, Any]] = {str(c["id"]): c for c in existing_comments}
    now = _utc_iso_now()
    added = 0

    for idx_r, spec in enumerate(reply_specs):
        if not isinstance(spec, dict):
            continue
        pid = str(spec.get("parentId") or "").strip()
        text = str(spec.get("text") or "").strip()
        if not pid or not text:
            continue
        parent = parents_by_id.get(pid)
        if parent is None:
            print(f"Aviso: parentId '{pid}' no encontrado en {target['id']}/feedback/ ni en la iteración base; se omitirá.", file=sys.stderr)
            continue

        cid = str(spec.get("id") or f"cmt_ai_{_dt.datetime.now(_dt.timezone.utc).strftime('%Y%m%d%H%M%S')}_{idx_r}_{pid[-6:]}")
        created = str(spec.get("createdAt") or (by_id[cid]["createdAt"] if cid in by_id else now))
        round_val = _normalize_round(spec.get("round"))
        if round_val is None:
            round_val = _normalize_round(getattr(args, "round", None))
        if round_val is None:
            round_val = target["number"]

        by_id[cid] = {
            "id": cid,
            "parentId": pid,
            "file": parent["file"],
            "scope": parent["scope"],
            "side": parent["side"],
            "lineNumber": parent["lineNumber"],
            "blockIndex": parent["blockIndex"],
            "excerpt": parent["excerpt"],
            "anchor": None,
            "suggestion": None,
            "category": "reply",
            "author": str(spec.get("author") or args.author),
            "origin": "ai",
            "round": round_val,
            "text": text,
            "createdAt": created,
            "updatedAt": now,
        }
        added += 1

    all_comments = sorted(by_id.values(), key=lambda c: c.get("createdAt") or "")
    payload = {
        "schemaVersion": "1.2",
        "exportedAt": now,
        "reviewer": args.author,
        "reportMeta": {"title": f"Respuestas de revisión IA — {target['id']}"},
        "summary": {
            "totalFiles": len({c["file"] for c in all_comments if c.get("file")}),
            "reviewedFiles": 0,
            "totalComments": len(all_comments),
            "byCategory": {"suggestion": 0, "question": 0, "blocker": 0, "approval": 0, "reply": len(all_comments)},
        },
        "reviewedPaths": [],
        "deletedIds": [],
        "resolutions": {},
        "comments": all_comments,
    }
    out_file.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Escrito {out_file} ({added} respuestas procesadas, {len(all_comments)} totales, resolutions={{}}).")
    return 0


def _locate_suggestion_span(
    norm_text: str,
    original_text: str,
    anchor: dict[str, Any] | None,
    line_number: int | None,
) -> tuple[tuple[int, int] | None, str, str]:
    """Locate a unique, unambiguous character span [start, end) in norm_text."""
    if not original_text:
        return None, "", "empty_original"

    quote = (anchor or {}).get("quote") if isinstance((anchor or {}).get("quote"), dict) else None
    if quote:
        prefix = str(quote.get("prefix") or "")
        suffix = str(quote.get("suffix") or "")
        if prefix or suffix:
            needle = prefix + original_text + suffix
            if norm_text.count(needle) == 1:
                idx = norm_text.index(needle) + len(prefix)
                return (idx, idx + len(original_text)), "contextual_quote", ""

    total_cnt = norm_text.count(original_text)
    if total_cnt == 1:
        idx = norm_text.index(original_text)
        return (idx, idx + len(original_text)), "unique_file", ""

    if isinstance(line_number, int) and line_number >= 1:
        lines = norm_text.splitlines(keepends=True)
        if lines:
            start_line_idx = max(0, line_number - 6)
            end_line_idx = min(len(lines), line_number + 5)
            win_start = sum(len(lines[k]) for k in range(start_line_idx))
            win_end = sum(len(lines[k]) for k in range(end_line_idx))
            window = norm_text[win_start:win_end]
            if window.count(original_text) == 1:
                local_idx = window.index(original_text)
                return (win_start + local_idx, win_start + local_idx + len(original_text)), "line_window", ""

    return None, "", ("ambiguous" if total_cnt > 1 else "not_found")


def apply_suggestions_to_project(
    project_dir: Path,
    *,
    iteration: str | None = None,
    include_base_open: bool = False,
    dry_run: bool = False,
    include_resolved: bool = False,
) -> dict[str, Any]:
    """Deterministically apply literal suggestion.originalText -> proposedText edits into an iteration folder."""
    project_resolved = project_dir.resolve()
    iterations = _discover_iterations(project_resolved)
    target = _resolve_iteration(iterations, iteration)
    target_dir = target["path"]

    if _is_symlink_or_junction(target_dir):
        raise ValueError(f"Se rechazó la carpeta enlazada: '{target_dir}'.")

    merged = _load_merged_feedback(_find_feedback_dir(target_dir))
    if include_base_open:
        idx = next(i for i, x in enumerate(iterations) if x["id"] == target["id"])
        if idx > 0:
            prev = iterations[idx - 1]
            prev_merged = _load_merged_feedback(_find_feedback_dir(prev["path"]))
            _merge_open_from_base(merged, prev_merged, prev["id"])

    comments_by_id = merged["commentsById"]
    resolutions = merged["resolutions"]

    applied: list[dict[str, Any]] = []
    skipped: list[dict[str, Any]] = []
    manual_needed: list[dict[str, Any]] = []

    by_file: dict[str, list[dict[str, Any]]] = {}
    for cm in sorted(comments_by_id.values(), key=lambda c: (c.get("file") or "", c.get("lineNumber") or 0, c["id"])):
        if cm.get("parentId"):
            continue
        is_resolved = resolutions.get(cm["id"], {}).get("status") == "resolved"
        if not include_resolved and is_resolved:
            continue
        cat = cm.get("category")
        if cat == "approval":
            continue
        sug = cm.get("suggestion")
        has_sug = isinstance(sug, dict) and bool(str(sug.get("proposedText") or "").strip()) and bool(str(sug.get("originalText") or ""))
        if not has_sug:
            manual_needed.append({
                "commentId": cm["id"],
                "file": cm.get("file") or "",
                "category": cat,
                "reason": "no_suggestion",
            })
            continue
        rel_file = str(cm.get("file") or "").replace("\\", "/").lstrip("/")
        if not rel_file:
            skipped.append({"commentId": cm["id"], "file": "", "reason": "missing_file_path"})
            continue
        by_file.setdefault(rel_file, []).append(cm)

    for rel_file, items in by_file.items():
        candidate = target_dir / rel_file
        if _is_symlink_or_junction(candidate) or not _is_within_dir(target_dir, candidate):
            for cm in items:
                skipped.append({"commentId": cm["id"], "file": rel_file, "reason": "unsafe_path"})
            continue
        if not candidate.is_file():
            for cm in items:
                skipped.append({"commentId": cm["id"], "file": rel_file, "reason": "file_not_found"})
            continue

        raw_text = candidate.read_bytes().decode("utf-8-sig")
        eol = "\r\n" if "\r\n" in raw_text else "\n"
        norm_text = raw_text.replace("\r\n", "\n").replace("\r", "\n")

        planned_edits: list[tuple[int, int, str, dict[str, Any], str]] = []
        for cm in items:
            sug = cm["suggestion"]
            orig_norm = str(sug["originalText"]).replace("\r\n", "\n").replace("\r", "\n")
            prop_norm = str(sug["proposedText"]).replace("\r\n", "\n").replace("\r", "\n")
            span, strategy, reason = _locate_suggestion_span(
                norm_text,
                orig_norm,
                cm.get("anchor"),
                cm.get("lineNumber"),
            )
            if span is None:
                skipped.append({
                    "commentId": cm["id"],
                    "file": rel_file,
                    "reason": reason,
                    "originalText": orig_norm,
                })
                continue

            s_start, s_end = span
            if any(not (s_end <= p_start or s_start >= p_end) for p_start, p_end, _, _, _ in planned_edits):
                skipped.append({
                    "commentId": cm["id"],
                    "file": rel_file,
                    "reason": "overlap",
                    "originalText": orig_norm,
                })
                continue

            planned_edits.append((s_start, s_end, prop_norm, cm, strategy))

        if planned_edits:
            updated_norm = norm_text
            for s_start, s_end, prop_norm, cm, strategy in sorted(planned_edits, key=lambda x: x[0], reverse=True):
                updated_norm = updated_norm[:s_start] + prop_norm + updated_norm[s_end:]
                applied.append({
                    "commentId": cm["id"],
                    "file": rel_file,
                    "strategy": strategy,
                    "originalText": cm["suggestion"]["originalText"],
                    "proposedText": cm["suggestion"]["proposedText"],
                })
            if not dry_run:
                out_text = updated_norm.replace("\n", eol) if eol == "\r\n" else updated_norm
                candidate.write_bytes(out_text.encode("utf-8"))

    return {
        "iteration": target["id"],
        "dryRun": dry_run,
        "appliedCount": len(applied),
        "skippedCount": len(skipped),
        "manualReviewNeededCount": len(manual_needed),
        "applied": applied,
        "skipped": skipped,
        "manualReviewNeeded": manual_needed,
    }


def cmd_apply_suggestions(args: argparse.Namespace) -> int:
    summary = apply_suggestions_to_project(
        Path(args.project),
        iteration=args.iteration,
        include_base_open=args.include_base_open,
        dry_run=args.dry_run,
        include_resolved=args.include_resolved,
    )
    if args.format == "json":
        print(json.dumps(summary, ensure_ascii=False, indent=2))
        return 0

    mode_lbl = "[dry-run] " if summary["dryRun"] else ""
    lines = [
        f"# {mode_lbl}Aplicación determinista de sugerencias (`{summary['iteration']}/`)",
        "",
        f"- **Aplicadas:** {summary['appliedCount']}",
        f"- **Omitidas:** {summary['skippedCount']}",
        f"- **Requieren revisión manual (sin propuesta literal):** {summary['manualReviewNeededCount']}",
        "",
    ]
    if summary["applied"]:
        lines.append("## Aplicadas")
        for it in summary["applied"]:
            lines.append(f"- `{it['commentId']}` (`{it['file']}`, `{it['strategy']}`): `{it['originalText']}` -> `{it['proposedText']}`")
        lines.append("")
    if summary["skipped"]:
        lines.append("## Omitidas")
        for it in summary["skipped"]:
            lines.append(f"- `{it['commentId']}` (`{it['file']}`): motivo `{it['reason']}`")
        lines.append("")
    print("\n".join(lines))
    return 0


def _collect_iteration_text_files(iter_dir: Path) -> dict[str, str]:
    _assert_no_symlinks_in_tree(iter_dir)
    docs: dict[str, str] = {}
    for cur_root, dirs, files in os.walk(iter_dir, followlinks=False):
        cur_path = Path(cur_root)
        dirs[:] = [
            d for d in sorted(dirs)
            if not _is_symlink_or_junction(cur_path / d)
            and not (cur_path == iter_dir and _strip_accents_lower(d) in FEEDBACK_ALIASES)
            and d.lower() not in {".git", ".github", "__pycache__"}
        ]
        for fname in sorted(files):
            if cur_path == iter_dir and fname.lower() == "iteration.json":
                continue
            ext = Path(fname).suffix.lower()
            if ext in BINARY_EXTENSIONS:
                continue
            fp = cur_path / fname
            if _is_symlink_or_junction(fp) or not _is_within_dir(iter_dir, fp):
                continue
            try:
                raw = fp.read_bytes()
                text = raw.decode("utf-8-sig")
            except (OSError, UnicodeDecodeError):
                continue
            rel = fp.relative_to(iter_dir).as_posix()
            docs[rel] = text.replace("\r\n", "\n").replace("\r", "\n")
    return docs


def _detect_renames(
    old_map: dict[str, str],
    new_map: dict[str, str],
    threshold: float = 0.60,
) -> dict[str, str]:
    old_only = sorted(p for p in old_map if p not in new_map)
    new_only = sorted(p for p in new_map if p not in old_map)
    if not old_only or not new_only:
        return {}

    candidates: list[tuple[float, str, str]] = []
    for op in old_only:
        op_is_md = Path(op).suffix.lower() in MD_EXTENSIONS
        ot = old_map[op]
        if not ot.strip():
            continue
        for np in new_only:
            np_is_md = Path(np).suffix.lower() in MD_EXTENSIONS
            if op_is_md != np_is_md:
                continue
            nt = new_map[np]
            if not nt.strip():
                continue
            ratio = difflib.SequenceMatcher(None, ot, nt).ratio()
            if ratio >= threshold:
                candidates.append((ratio, op, np))

    candidates.sort(key=lambda x: (-x[0], x[1], x[2]))
    used_old: set[str] = set()
    used_new: set[str] = set()
    rename_map: dict[str, str] = {}
    for _, op, np in candidates:
        if op in used_old or np in used_new:
            continue
        rename_map[op] = np
        used_old.add(op)
        used_new.add(np)
    return rename_map


def _split_lines_raw(text: str) -> list[str]:
    norm = str(text or "").replace("\r\n", "\n").replace("\r", "\n")
    if not norm:
        return []
    lines = norm.split("\n")
    if lines and lines[-1] == "":
        lines.pop()
    return lines


def _compute_section_headings(lines: list[str]) -> list[str]:
    headings: list[str] = []
    current = ""
    for ln in lines:
        if re.match(r"^#{1,6}\s+.+$", ln):
            current = ln.strip()
        headings.append(current)
    return headings


def _strip_md_inline(s: str) -> str:
    out = re.sub(r"!\[([^\]]*)\]\([^)]*\)", r"\1", str(s or ""))
    out = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", out)
    return re.sub(r"[`*_~]", "", out)


def _tokenize_words(s: str) -> list[str]:
    return [t for t in re.findall(r"[^\s]+", str(s or "")) if t]


def _word_similarity(a: str, b: str) -> float:
    if a == b:
        return 1.0
    wa = _tokenize_words(a)
    wb = _tokenize_words(b)
    if not wa and not wb:
        return 1.0
    if not wa or not wb:
        return 0.0
    return difflib.SequenceMatcher(None, wa, wb).ratio()


def _capture_anchor_python(
    lines: list[str],
    headings: list[str],
    line_number: int,
    side: str = "after",
    orig_quote: dict[str, Any] | None = None,
) -> dict[str, Any] | None:
    if not line_number or line_number < 1 or line_number > len(lines):
        return None
    idx = line_number - 1
    anchor: dict[str, Any] = {
        "lineNumber": line_number,
        "side": side or "after",
        "exactText": lines[idx][:400],
        "contextBefore": lines[idx - 1][:200] if idx > 0 else "",
        "contextAfter": lines[idx + 1][:200] if idx + 1 < len(lines) else "",
        "sectionHeading": headings[idx] if idx < len(headings) else "",
    }
    if isinstance(orig_quote, dict) and str(orig_quote.get("exact") or "").strip():
        q_exact = str(orig_quote["exact"]).strip()[:300]
        if q_exact.lower() in lines[idx].lower() or q_exact.lower() in _strip_md_inline(lines[idx]).lower():
            anchor["quote"] = {
                "exact": q_exact,
                "prefix": str(orig_quote.get("prefix") or "")[-40:],
                "suffix": str(orig_quote.get("suffix") or "")[:40],
            }
    return anchor


def _find_line_by_quote(
    lines: list[str],
    headings: list[str],
    quote: dict[str, Any] | None,
    section_heading: str,
) -> int | None:
    if not lines or not isinstance(quote, dict) or not quote.get("exact"):
        return None
    q_trim = str(quote["exact"]).strip()
    if len(q_trim) < 2:
        return None
    q_low = q_trim.lower()
    pref_low = str(quote.get("prefix") or "").strip().lower()
    suf_low = str(quote.get("suffix") or "").strip().lower()

    best_ln = -1
    best_score = -1.0
    for i, raw in enumerate(lines):
        plain = _strip_md_inline(raw)
        raw_low = raw.lower()
        plain_low = plain.lower()
        if q_low not in raw_low and q_low not in plain_low:
            continue
        score = 1.0
        if q_low in raw_low:
            score += 0.5
        if pref_low and (pref_low in raw_low or pref_low in plain_low):
            score += 1.5
        if suf_low and (suf_low in raw_low or suf_low in plain_low):
            score += 1.5
        if section_heading and i < len(headings) and headings[i] == section_heading:
            score += 1.0
        if score > best_score:
            best_score = score
            best_ln = i + 1
    return best_ln if best_ln != -1 else None


def _find_best_line(
    lines: list[str],
    headings: list[str],
    anchor: dict[str, Any],
) -> tuple[int, str, float] | None:
    if not lines:
        return None
    target_trim = str(anchor.get("exactText") or "").strip()
    orig_ln = anchor.get("lineNumber")
    ctx_b = str(anchor.get("contextBefore") or "").strip()
    ctx_a = str(anchor.get("contextAfter") or "").strip()
    sec_h = str(anchor.get("sectionHeading") or "")

    if not target_trim:
        if isinstance(orig_ln, int) and 1 <= orig_ln <= len(lines) and not lines[orig_ln - 1].strip():
            prev_ok = not ctx_b or (orig_ln > 1 and lines[orig_ln - 2].strip() == ctx_b)
            next_ok = not ctx_a or (orig_ln < len(lines) and lines[orig_ln].strip() == ctx_a)
            if prev_ok or next_ok:
                return (orig_ln, "exact", 1.0)
        if ctx_b or ctx_a:
            best_blank = -1
            best_bs = -1
            for bi, ln in enumerate(lines):
                if ln.strip():
                    continue
                bs = 0
                if ctx_b and bi > 0 and lines[bi - 1].strip() == ctx_b:
                    bs += 2
                if ctx_a and bi + 1 < len(lines) and lines[bi + 1].strip() == ctx_a:
                    bs += 2
                if sec_h and headings[bi] == sec_h:
                    bs += 1
                if bs > best_bs:
                    best_bs = bs
                    best_blank = bi + 1
            if best_blank != -1 and best_bs >= 2:
                return (best_blank, "exact" if best_blank == orig_ln else "relocated", 0.9)
        return None

    if isinstance(orig_ln, int) and 1 <= orig_ln <= len(lines) and lines[orig_ln - 1].strip() == target_trim:
        return (orig_ln, "exact", 1.0)

    exact_matches: list[tuple[float, int]] = []
    for i, ln in enumerate(lines):
        if ln.strip() == target_trim:
            sc = 0.0
            if ctx_b and i > 0 and lines[i - 1].strip() == ctx_b:
                sc += 2.0
            if ctx_a and i + 1 < len(lines) and lines[i + 1].strip() == ctx_a:
                sc += 2.0
            if sec_h and headings[i] == sec_h:
                sc += 1.0
            if isinstance(orig_ln, int):
                sc -= abs((i + 1) - orig_ln) * 0.0001
            exact_matches.append((sc, i + 1))
    if exact_matches:
        exact_matches.sort(key=lambda x: -x[0])
        return (exact_matches[0][1], "relocated", 0.95)

    if len(target_trim) >= 4:
        best_ln = -1
        best_score = 0.0
        best_raw = 0.0
        for j, ln in enumerate(lines):
            cand = ln.strip()
            if not cand:
                continue
            sim = _word_similarity(target_trim, cand)
            if sim < 0.50:
                continue
            score = sim
            if sec_h and headings[j] == sec_h:
                score += 0.08
            if ctx_b and j > 0 and lines[j - 1].strip() == ctx_b:
                score += 0.06
            if ctx_a and j + 1 < len(lines) and lines[j + 1].strip() == ctx_a:
                score += 0.06
            if score > best_score:
                best_score = score
                best_raw = sim
                best_ln = j + 1
        if best_ln != -1:
            return (best_ln, "fuzzy", best_raw)
    return None


def _project_old_line_through_diff(
    old_line_num: int,
    old_lines: list[str],
    new_lines: list[str],
    anchor: dict[str, Any],
    new_headings: list[str],
) -> dict[str, Any] | None:
    if not old_line_num or old_line_num < 1 or old_line_num > len(old_lines):
        return None
    target_idx = old_line_num - 1
    sec_h = str(anchor.get("sectionHeading") or "")
    sm = difflib.SequenceMatcher(None, old_lines, new_lines, autojunk=False)
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if not (i1 <= target_idx < i2):
            continue
        if tag == "equal":
            new_ln = j1 + (target_idx - i1) + 1
            return {
                "side": "after",
                "lineNumber": new_ln,
                "status": "relocated",
                "note": f"Proyectado desde L{old_line_num}",
            }
        if tag == "replace":
            best_j = None
            best_sim = -1.0
            old_txt = old_lines[target_idx].strip()
            for j in range(j1, j2):
                cand_txt = new_lines[j].strip()
                if not cand_txt:
                    continue
                if sec_h and new_headings[j] != sec_h:
                    continue
                sim = _word_similarity(old_txt, cand_txt)
                if sim > best_sim:
                    best_sim = sim
                    best_j = j
            if best_j is None and j2 > j1:
                offset = min(target_idx - i1, (j2 - j1) - 1)
                cand_j = j1 + offset
                if not sec_h or new_headings[cand_j] == sec_h:
                    best_j = cand_j
            if best_j is not None:
                return {
                    "side": "after",
                    "lineNumber": best_j + 1,
                    "status": "projected",
                    "note": f"Proyectado desde versión anterior (L{old_line_num})",
                }
        return {
            "side": "before",
            "lineNumber": old_line_num,
            "status": "on_deleted",
            "note": "Línea eliminada en la nueva versión",
        }
    return None


def _find_heading_fallback(lines: list[str], section_heading: str) -> int | None:
    if not section_heading:
        return None
    target = section_heading.strip()
    for i, ln in enumerate(lines):
        if ln.strip() == target:
            return i + 1
    best_ln = -1
    best_sim = 0.0
    for j, ln in enumerate(lines):
        if not re.match(r"^#{1,6}\s+", ln):
            continue
        sim = _word_similarity(target, ln.strip())
        if sim >= 0.65 and sim > best_sim:
            best_sim = sim
            best_ln = j + 1
    return best_ln if best_ln != -1 else None


def _relocate_comment_python(
    comment: dict[str, Any],
    old_text: str,
    new_text: str,
    renamed_from: str | None = None,
) -> dict[str, Any]:
    rename_suffix = f" · archivo renombrado desde {renamed_from}" if renamed_from else ""
    if comment.get("scope") == "file" or not comment.get("lineNumber"):
        return {
            "side": comment.get("side"),
            "lineNumber": comment.get("lineNumber"),
            "status": "file",
            "note": (f"Archivo renombrado desde {renamed_from}" if renamed_from else ""),
        }

    raw_anchor = comment.get("anchor")
    anchor = dict(raw_anchor) if isinstance(raw_anchor, dict) else {
        "lineNumber": comment.get("lineNumber"),
        "side": comment.get("side") or "after",
        "exactText": comment.get("excerpt") or "",
        "contextBefore": "",
        "contextAfter": "",
        "sectionHeading": "",
    }
    if not anchor.get("lineNumber"):
        anchor["lineNumber"] = comment.get("lineNumber")

    orig_ln = anchor.get("lineNumber")
    old_lines = _split_lines_raw(old_text)
    new_lines = _split_lines_raw(new_text)
    old_headings = _compute_section_headings(old_lines)
    new_headings = _compute_section_headings(new_lines)

    new_hit = _find_best_line(new_lines, new_headings, anchor)
    if new_hit:
        ln, level, _ = new_hit
        if level == "exact":
            return {"side": "after", "lineNumber": ln, "status": "exact", "note": rename_suffix.lstrip(" · ")}
        if level == "relocated":
            return {"side": "after", "lineNumber": ln, "status": "relocated", "note": f"Movido de L{orig_ln} a L{ln}{rename_suffix}"}
        return {"side": "after", "lineNumber": ln, "status": "fuzzy", "note": f"Texto editado (original L{orig_ln}){rename_suffix}"}

    q_ln = _find_line_by_quote(new_lines, new_headings, anchor.get("quote"), str(anchor.get("sectionHeading") or ""))
    if q_ln is not None:
        return {"side": "after", "lineNumber": q_ln, "status": "relocated", "note": f"Cita reubicada (antes L{orig_ln}){rename_suffix}"}

    old_hit = _find_best_line(old_lines, old_headings, anchor)
    if old_hit:
        proj = _project_old_line_through_diff(old_hit[0], old_lines, new_lines, anchor, new_headings)
        if proj:
            if rename_suffix:
                proj["note"] = f"{proj['note']}{rename_suffix}"
            return proj
        return {
            "side": "before",
            "lineNumber": old_hit[0],
            "status": "on_deleted",
            "note": f"Solo encontrado en versión anterior (L{old_hit[0]}){rename_suffix}",
        }

    sec_ln = _find_heading_fallback(new_lines, str(anchor.get("sectionHeading") or ""))
    if sec_ln is not None:
        return {
            "side": "after",
            "lineNumber": sec_ln,
            "status": "section_fallback",
            "note": f"Párrafo modificado · anclado a \"{anchor.get('sectionHeading')}\"{rename_suffix}",
        }

    return {
        "side": None,
        "lineNumber": None,
        "status": "outdated",
        "note": f"Desactualizado (original: L{orig_ln}){rename_suffix}",
    }


def _fold_chain_feedback(iterations: list[dict[str, Any]], up_to_idx: int) -> dict[str, Any]:
    """Fold feedback from iteracion_1..up_to_idx preserving later edits/resolutions/deletions."""
    chain_comments: dict[str, dict[str, Any]] = {}
    chain_resolutions: dict[str, dict[str, Any]] = {}
    chain_deleted: set[str] = set()
    first_iter_by_id: dict[str, str] = {}

    for idx in range(0, up_to_idx + 1):
        it = iterations[idx]
        merged = _load_merged_feedback(_find_feedback_dir(it["path"]))
        chain_deleted.update(merged["deletedIds"])
        for cid, r_obj in merged["resolutions"].items():
            cur_r = chain_resolutions.get(cid)
            if cur_r is None or str(r_obj.get("at") or "") > str(cur_r.get("at") or ""):
                chain_resolutions[cid] = r_obj
        for cid, cm in merged["commentsById"].items():
            if cid in chain_deleted:
                continue
            if cid not in first_iter_by_id:
                co = cm.get("carryOver") if isinstance(cm.get("carryOver"), dict) else {}
                first_iter_by_id[cid] = str(co.get("firstIteration") or cm.get("inheritedFrom") or it["id"])
            existing = chain_comments.get(cid)
            if existing is None:
                chain_comments[cid] = dict(cm)
            else:
                ex_inh = bool(existing.get("inheritedFrom"))
                nw_inh = bool(cm.get("inheritedFrom"))
                if ex_inh and not nw_inh:
                    chain_comments[cid] = dict(cm)
                elif not ex_inh and nw_inh:
                    continue
                elif cm.get("updatedAt", "") >= existing.get("updatedAt", ""):
                    chain_comments[cid] = dict(cm)

    for did in chain_deleted:
        chain_comments.pop(did, None)

    return {
        "commentsById": chain_comments,
        "resolutions": chain_resolutions,
        "deletedIds": sorted(chain_deleted),
        "firstIterById": first_iter_by_id,
    }


def reanchor_feedback_between_iterations(
    project_dir: Path,
    *,
    from_iteration: str | None = None,
    to_iteration: str | None = None,
    include_chain: bool = True,
    dry_run: bool = False,
    filename: str = DEFAULT_CARRYOVER_FILENAME,
) -> dict[str, Any]:
    """Re-anchor open threads from from_iteration onto to_iteration documents."""
    project_resolved = project_dir.resolve()
    iterations = _discover_iterations(project_resolved)
    if len(iterations) < 2:
        raise ValueError("Se necesitan al menos 2 iteraciones en el proyecto para recalcular feedback.")

    to_iter = _resolve_iteration(iterations, to_iteration)
    to_idx = next(i for i, x in enumerate(iterations) if x["id"] == to_iter["id"])
    if from_iteration:
        from_iter = _resolve_iteration(iterations, from_iteration)
        from_idx = next(i for i, x in enumerate(iterations) if x["id"] == from_iter["id"])
    else:
        if to_idx == 0:
            raise ValueError(f"La iteración '{to_iter['id']}' no tiene iteración anterior para arrastrar feedback.")
        from_idx = to_idx - 1
        from_iter = iterations[from_idx]

    if from_iter["id"] == to_iter["id"]:
        raise ValueError("Las iteraciones --from y --to deben ser distintas.")

    feedback_dir = to_iter["path"] / "feedback"
    out_file = feedback_dir / filename
    if _is_symlink_or_junction(out_file) or not _is_within_dir(feedback_dir, out_file):
        raise ValueError(f"Ruta de salida no permitida en feedback/: '{out_file}'.")

    if include_chain:
        source_state = _fold_chain_feedback(iterations, from_idx)
        first_iter_map = source_state["firstIterById"]
    else:
        source_state = _load_merged_feedback(_find_feedback_dir(from_iter["path"]))
        first_iter_map = {}

    target_state = _load_merged_feedback(
        _find_feedback_dir(to_iter["path"]),
        exclude_filenames={filename},
    )
    target_deleted = set(target_state["deletedIds"])
    target_res = target_state["resolutions"]
    target_comments = target_state["commentsById"]

    old_docs = _collect_iteration_text_files(from_iter["path"])
    new_docs = _collect_iteration_text_files(to_iter["path"])
    rename_map = _detect_renames(old_docs, new_docs)
    # Also resolve cumulative historical renames when a comment still references an older path
    historical_rename_map: dict[str, str] = {}
    historical_docs_by_iter: dict[str, dict[str, str]] = {from_iter["id"]: old_docs, to_iter["id"]: new_docs}
    if include_chain and from_idx > 0:
        prev_iter_docs = _collect_iteration_text_files(iterations[0]["path"])
        historical_docs_by_iter[iterations[0]["id"]] = prev_iter_docs
        for k in range(0, from_idx):
            next_iter_docs = (
                old_docs if k + 1 == from_idx else _collect_iteration_text_files(iterations[k + 1]["path"])
            )
            historical_docs_by_iter[iterations[k + 1]["id"]] = next_iter_docs
            step_renames = _detect_renames(prev_iter_docs, next_iter_docs)
            for old_p, new_p in step_renames.items():
                historical_rename_map[old_p] = new_p
            # Flatten transitive renames (A -> B -> C becomes A -> C)
            for k_p, v_p in list(historical_rename_map.items()):
                if v_p in step_renames:
                    historical_rename_map[k_p] = step_renames[v_p]
            prev_iter_docs = next_iter_docs

    src_comments = source_state["commentsById"]
    src_res = source_state["resolutions"]

    replies_by_parent: dict[str, list[dict[str, Any]]] = {}
    for cm in src_comments.values():
        pid = cm.get("parentId")
        if pid:
            replies_by_parent.setdefault(pid, []).append(cm)
    for plist in replies_by_parent.values():
        plist.sort(key=lambda r: r.get("createdAt") or "")

    open_roots = [
        cm for cm in src_comments.values()
        if not cm.get("parentId")
        and src_res.get(cm["id"], {}).get("status") != "resolved"
        and cm["id"] not in target_deleted
    ]
    open_roots.sort(key=lambda c: (c.get("file") or "", c.get("lineNumber") or 0, c["id"]))

    carried_comments: list[dict[str, Any]] = []
    report_items: list[dict[str, Any]] = []
    by_status: dict[str, int] = {}
    skipped_resolved_in_target = 0
    carried_roots = 0
    carried_replies = 0
    open_blockers = 0
    ready_to_verify = 0
    renamed_files_used: set[str] = set()

    for root in open_roots:
        cid = root["id"]
        if target_res.get(cid, {}).get("status") == "resolved":
            skipped_resolved_in_target += 1
            continue
        # If target already has a non-inherited edit of the same root id, skip duplicating it
        t_existing = target_comments.get(cid)
        if t_existing and not t_existing.get("inheritedFrom"):
            continue

        orig_file = str(root.get("file") or "")
        new_file = rename_map.get(orig_file, orig_file)
        if new_file == orig_file and orig_file not in old_docs and orig_file not in new_docs and orig_file in historical_rename_map:
            cand_hist = historical_rename_map[orig_file]
            new_file = rename_map.get(cand_hist, cand_hist)
        renamed_from = orig_file if new_file != orig_file else None
        if renamed_from:
            renamed_files_used.add(renamed_from)

        old_txt = old_docs.get(orig_file, "")
        if not old_txt and renamed_from:
            for h_docs in reversed(list(historical_docs_by_iter.values())):
                if orig_file in h_docs:
                    old_txt = h_docs[orig_file]
                    break
        new_txt = new_docs.get(new_file, "")
        reloc = _relocate_comment_python(root, old_txt, new_txt, renamed_from=renamed_from)
        status = reloc["status"]
        by_status[status] = by_status.get(status, 0) + 1

        if root.get("category") == "blocker":
            open_blockers += 1
        if status in ("fuzzy", "projected", "on_deleted", "section_fallback"):
            ready_to_verify += 1

        orig_anchor = root.get("anchor") if isinstance(root.get("anchor"), dict) else None
        orig_quote = orig_anchor.get("quote") if orig_anchor and isinstance(orig_anchor.get("quote"), dict) else None
        new_lines = _split_lines_raw(new_txt)
        new_headings = _compute_section_headings(new_lines)

        new_anchor = orig_anchor
        if reloc["side"] == "after" and isinstance(reloc["lineNumber"], int):
            fresh_anchor = _capture_anchor_python(new_lines, new_headings, reloc["lineNumber"], "after", orig_quote)
            if fresh_anchor is not None:
                new_anchor = fresh_anchor

        prev_co = root.get("carryOver") if isinstance(root.get("carryOver"), dict) else {}
        first_iter = first_iter_map.get(cid) or str(prev_co.get("firstIteration") or from_iter["id"])

        carried_root: dict[str, Any] = {
            "id": cid,
            "parentId": None,
            "file": new_file,
            "scope": root["scope"],
            "side": reloc["side"],
            "lineNumber": reloc["lineNumber"],
            "blockIndex": root["blockIndex"] if status == "exact" and not renamed_from else None,
            "excerpt": str(new_anchor["exactText"])[:180] if (new_anchor and new_anchor.get("exactText")) else root["excerpt"],
            "anchor": new_anchor,
            "suggestion": root.get("suggestion"),
            "category": root["category"],
            "author": root["author"],
            "origin": root.get("origin", "human"),
            "round": root.get("round"),
            "text": root["text"],
            "createdAt": root["createdAt"],
            "updatedAt": root["updatedAt"],
            "inheritedFrom": from_iter["id"],
            "carryOver": {
                "fromIteration": from_iter["id"],
                "firstIteration": first_iter,
                "status": status,
                "note": reloc["note"],
                "previousFile": orig_file,
                "previousLine": root.get("lineNumber"),
                "previousExcerpt": root.get("excerpt", ""),
                "renamedFrom": renamed_from,
            },
        }
        carried_comments.append(carried_root)
        carried_roots += 1

        report_items.append({
            "commentId": cid,
            "category": root["category"],
            "previousFile": orig_file,
            "file": new_file,
            "previousLine": root.get("lineNumber"),
            "lineNumber": reloc["lineNumber"],
            "status": status,
            "note": reloc["note"],
            "renamedFrom": renamed_from,
            "firstIteration": first_iter,
        })

        for rp in replies_by_parent.get(cid, []):
            rp_id = rp["id"]
            if rp_id in target_deleted:
                continue
            rp_existing = target_comments.get(rp_id)
            if rp_existing and not rp_existing.get("inheritedFrom"):
                continue
            carried_comments.append({
                "id": rp_id,
                "parentId": cid,
                "file": new_file,
                "scope": root["scope"],
                "side": reloc["side"],
                "lineNumber": reloc["lineNumber"],
                "blockIndex": None,
                "excerpt": carried_root["excerpt"],
                "anchor": None,
                "suggestion": None,
                "category": "reply",
                "author": rp["author"],
                "origin": rp.get("origin", "human"),
                "round": rp.get("round"),
                "text": rp["text"],
                "createdAt": rp["createdAt"],
                "updatedAt": rp["updatedAt"],
                "inheritedFrom": from_iter["id"],
            })
            carried_replies += 1

    now = _utc_iso_now()
    by_cat = {"suggestion": 0, "question": 0, "blocker": 0, "approval": 0, "reply": 0}
    for cm in carried_comments:
        cat = cm.get("category")
        if cat in by_cat:
            by_cat[cat] += 1

    payload = {
        "schemaVersion": "1.2",
        "exportedAt": now,
        "reviewer": "Carry-over Automático",
        "reportMeta": {
            "title": f"Hilos arrastrados: {from_iter['id']} → {to_iter['id']}",
            "carryOverFrom": from_iter["id"],
            "carryOverTo": to_iter["id"],
            "includeChain": include_chain,
        },
        "summary": {
            "totalFiles": len({c["file"] for c in carried_comments if c.get("file")}),
            "reviewedFiles": 0,
            "totalComments": len(carried_comments),
            "byCategory": by_cat,
        },
        "reviewedPaths": [],
        "deletedIds": [],
        "resolutions": {},
        "comments": carried_comments,
    }

    if not dry_run:
        feedback_dir.mkdir(parents=True, exist_ok=True)
        out_file.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    return {
        "fromIteration": from_iter["id"],
        "toIteration": to_iter["id"],
        "includeChain": include_chain,
        "dryRun": dry_run,
        "outputFile": str(out_file),
        "carriedRoots": carried_roots,
        "carriedReplies": carried_replies,
        "skippedResolvedInTarget": skipped_resolved_in_target,
        "renamedFilesCount": len(renamed_files_used),
        "openBlockersCount": open_blockers,
        "readyToVerifyCount": ready_to_verify,
        "byStatus": by_status,
        "items": report_items,
    }


def _format_reanchor_markdown(summary: dict[str, Any]) -> str:
    mode_lbl = "[dry-run] " if summary["dryRun"] else ""
    lines = [
        f"# {mode_lbl}Recálculo de feedback (`{summary['fromIteration']}` → `{summary['toIteration']}`)",
        "",
        f"- **Hilos abiertos arrastrados:** {summary['carriedRoots']} (+{summary['carriedReplies']} respuestas)",
        f"- **Listos para verificar (modificados/proyectados):** {summary['readyToVerifyCount']}",
        f"- **Bloqueantes abiertos:** {summary['openBlockersCount']}",
        f"- **Archivos renombrados detectados:** {summary['renamedFilesCount']}",
        f"- **Ya resueltos en destino (omitidos):** {summary['skippedResolvedInTarget']}",
        f"- **Archivo:** `{summary['outputFile']}`",
        "",
    ]
    if summary["byStatus"]:
        stats_str = ", ".join(f"`{k}`: {v}" for k, v in sorted(summary["byStatus"].items()))
        lines.extend([f"**Estados de reubicación:** {stats_str}", ""])
    if summary["items"]:
        lines.extend([
            "| Hilo | Archivo | Línea | Estado | Nota |",
            "| --- | --- | --- | --- | --- |",
        ])
        for it in summary["items"]:
            loc = f"L{it['lineNumber']}" if it["lineNumber"] else "Archivo/Outdated"
            lines.append(f"| `{it['commentId']}` | `{it['file']}` | {loc} | `{it['status']}` | {it['note'] or '—'} |")
        lines.append("")
    return "\n".join(lines)


def cmd_reanchor_feedback(args: argparse.Namespace) -> int:
    summary = reanchor_feedback_between_iterations(
        Path(args.project),
        from_iteration=args.from_iteration,
        to_iteration=args.to_iteration,
        include_chain=not args.no_chain,
        dry_run=args.dry_run,
        filename=args.filename,
    )
    if args.format == "json":
        print(json.dumps(summary, ensure_ascii=False, indent=2))
    else:
        print(_format_reanchor_markdown(summary))
    return 0


def release_iteration(
    project_dir: Path,
    *,
    from_iteration: str | None = None,
    to_iteration: str | None = None,
    replies_json: str | Path | None = None,
    replies_list: list[dict[str, Any]] | None = None,
    status: str = "in_review",
    prev_status: str | None = None,
    title: str | None = None,
    description: str | None = None,
    by: str = "Asistente IA",
    round_num: int | None = None,
    author: str = "Asistente IA",
    include_chain: bool = True,
    dry_run: bool = False,
    carryover_filename: str = DEFAULT_CARRYOVER_FILENAME,
    ai_filename: str = "feedback_ai_assistant.json",
) -> dict[str, Any]:
    """Orchestrate iteration release: re-anchor open threads, write AI replies, update iteration statuses."""
    if status not in ITERATION_STATUSES:
        raise ValueError(f"Estado inválido '{status}'. Válidos: {', '.join(ITERATION_STATUSES)}")
    if prev_status is not None and prev_status not in ITERATION_STATUSES:
        raise ValueError(f"Estado previo inválido '{prev_status}'. Válidos: {', '.join(ITERATION_STATUSES)}")

    project_resolved = project_dir.resolve()
    iterations = _discover_iterations(project_resolved)
    to_iter = _resolve_iteration(iterations, to_iteration)
    to_idx = next(i for i, x in enumerate(iterations) if x["id"] == to_iter["id"])
    from_iter = _resolve_iteration(iterations, from_iteration) if from_iteration else (iterations[to_idx - 1] if to_idx > 0 else None)

    reanchor_summary: dict[str, Any] | None = None
    if from_iter is not None and from_iter["id"] != to_iter["id"]:
        reanchor_summary = reanchor_feedback_between_iterations(
            project_resolved,
            from_iteration=from_iter["id"],
            to_iteration=to_iter["id"],
            include_chain=include_chain,
            dry_run=dry_run,
            filename=carryover_filename,
        )

    # Load reply specs if provided
    reply_specs: list[dict[str, Any]] = []
    if isinstance(replies_list, list):
        reply_specs = replies_list
    elif replies_json:
        rpath = Path(replies_json)
        if not rpath.is_absolute():
            rpath = project_resolved / rpath
        raw_r = json.loads(rpath.read_text(encoding="utf-8-sig"))
        if isinstance(raw_r, dict) and isinstance(raw_r.get("replies"), list):
            reply_specs = raw_r["replies"]
        elif isinstance(raw_r, list):
            reply_specs = raw_r
        else:
            raise ValueError("--replies-json debe ser una lista JSON o un objeto con clave 'replies'.")

    ai_replies_written = 0
    ai_replies_skipped = 0
    ai_output_file: str | None = None

    if reply_specs:
        feedback_dir = to_iter["path"] / "feedback"
        out_ai = feedback_dir / ai_filename
        if _is_symlink_or_junction(out_ai) or not _is_within_dir(feedback_dir, out_ai):
            raise ValueError(f"Ruta de salida no permitida en feedback/: '{out_ai}'.")
        ai_output_file = str(out_ai)

        # Build parent index from target feedback (incl. carryover if written), plus chain/base fallback for dry-run
        parents_state = _load_merged_feedback(_find_feedback_dir(to_iter["path"]))
        if from_iter is not None:
            from_idx = next(i for i, x in enumerate(iterations) if x["id"] == from_iter["id"])
            if include_chain:
                chain_state = _fold_chain_feedback(iterations, from_idx)
                for cid, cm in chain_state["commentsById"].items():
                    parents_state["commentsById"].setdefault(cid, cm)
            else:
                prev_state = _load_merged_feedback(_find_feedback_dir(from_iter["path"]))
                _merge_open_from_base(parents_state, prev_state, from_iter["id"])

        parents_by_id = parents_state["commentsById"]
        valid_specs: list[dict[str, Any]] = []
        for spec in reply_specs:
            if not isinstance(spec, dict):
                continue
            pid = str(spec.get("parentId") or "").strip()
            txt = str(spec.get("text") or "").strip()
            if not pid or not txt or pid not in parents_by_id:
                ai_replies_skipped += 1
                continue
            valid_specs.append(spec)
        ai_replies_written = len(valid_specs)

        if not dry_run and valid_specs:
            feedback_dir.mkdir(parents=True, exist_ok=True)
            existing_comments: list[dict[str, Any]] = []
            if out_ai.is_file():
                try:
                    old_d = json.loads(out_ai.read_text(encoding="utf-8-sig"))
                    if isinstance(old_d, dict) and isinstance(old_d.get("comments"), list):
                        existing_comments = [c for c in old_d["comments"] if isinstance(c, dict) and c.get("id")]
                except Exception:
                    existing_comments = []
            by_id: dict[str, dict[str, Any]] = {str(c["id"]): c for c in existing_comments}
            now = _utc_iso_now()
            for idx_r, spec in enumerate(valid_specs):
                pid = str(spec["parentId"]).strip()
                parent = parents_by_id[pid]
                cid = str(spec.get("id") or f"cmt_ai_{_dt.datetime.now(_dt.timezone.utc).strftime('%Y%m%d%H%M%S')}_{idx_r}_{pid[-6:]}")
                created = str(spec.get("createdAt") or (by_id[cid]["createdAt"] if cid in by_id else now))
                r_val = _normalize_round(spec.get("round")) or _normalize_round(round_num) or to_iter["number"]
                by_id[cid] = {
                    "id": cid,
                    "parentId": pid,
                    "file": parent["file"],
                    "scope": parent["scope"],
                    "side": parent["side"],
                    "lineNumber": parent["lineNumber"],
                    "blockIndex": parent["blockIndex"],
                    "excerpt": parent["excerpt"],
                    "anchor": None,
                    "suggestion": None,
                    "category": "reply",
                    "author": str(spec.get("author") or author),
                    "origin": "ai",
                    "round": r_val,
                    "text": str(spec["text"]).strip(),
                    "createdAt": created,
                    "updatedAt": now,
                }
            all_comments = sorted(by_id.values(), key=lambda c: c.get("createdAt") or "")
            payload = {
                "schemaVersion": "1.2",
                "exportedAt": now,
                "reviewer": author,
                "reportMeta": {"title": f"Respuestas de revisión IA — {to_iter['id']}"},
                "summary": {
                    "totalFiles": len({c["file"] for c in all_comments if c.get("file")}),
                    "reviewedFiles": 0,
                    "totalComments": len(all_comments),
                    "byCategory": {"suggestion": 0, "question": 0, "blocker": 0, "approval": 0, "reply": len(all_comments)},
                },
                "reviewedPaths": [],
                "deletedIds": [],
                "resolutions": {},
                "comments": all_comments,
            }
            out_ai.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    now = _utc_iso_now()
    to_meta = dict(to_iter["meta"])
    to_meta["status"] = status
    if title is not None:
        to_meta["title"] = title.strip() or f"Iteración {to_iter['number']}"
    if description is not None:
        to_meta["description"] = description.strip()
    to_meta["updatedAt"] = now
    to_meta["updatedBy"] = by

    if not dry_run:
        _write_iteration_meta(to_iter["path"], to_meta)
        if prev_status and from_iter is not None:
            p_meta = dict(from_iter["meta"])
            p_meta["status"] = prev_status
            p_meta["updatedAt"] = now
            p_meta["updatedBy"] = by
            _write_iteration_meta(from_iter["path"], p_meta)

    return {
        "dryRun": dry_run,
        "fromIteration": from_iter["id"] if from_iter else None,
        "toIteration": to_iter["id"],
        "status": to_meta["status"],
        "prevStatus": prev_status if (from_iter is not None and prev_status) else None,
        "title": to_meta["title"],
        "aiRepliesProcessed": ai_replies_written,
        "aiRepliesSkipped": ai_replies_skipped,
        "aiOutputFile": ai_output_file,
        "reanchor": reanchor_summary,
    }


def _format_release_markdown(res: dict[str, Any]) -> str:
    mode_lbl = "[dry-run] " if res["dryRun"] else ""
    lines = [
        f"# {mode_lbl}Release de iteración: `{res['toIteration']}`",
        "",
        f"- **Título:** {res['title']}",
        f"- **Estado destino:** `{res['status']}` ({ITERATION_STATUS_LABELS.get(res['status'], res['status'])})",
    ]
    if res["prevStatus"] and res["fromIteration"]:
        lines.append(f"- **Estado anterior (`{res['fromIteration']}`):** `{res['prevStatus']}`")
    if res["aiOutputFile"]:
        lines.append(f"- **Respuestas IA:** {res['aiRepliesProcessed']} procesadas ({res['aiRepliesSkipped']} omitidas) → `{res['aiOutputFile']}`")
    re_sum = res.get("reanchor")
    if re_sum:
        lines.extend([
            f"- **Hilos arrastrados desde `{re_sum['fromIteration']}`:** {re_sum['carriedRoots']} (+{re_sum['carriedReplies']} respuestas)",
            f"- **Listos para verificar:** {re_sum['readyToVerifyCount']}",
            f"- **Bloqueantes abiertos:** {re_sum['openBlockersCount']}",
            f"- **Renombrados detectados:** {re_sum['renamedFilesCount']}",
        ])
    lines.append("")
    return "\n".join(lines)


def cmd_release_iteration(args: argparse.Namespace) -> int:
    res = release_iteration(
        Path(args.project),
        from_iteration=args.from_iteration,
        to_iteration=args.to_iteration,
        replies_json=args.replies_json,
        status=args.status,
        prev_status=args.prev_status,
        title=args.title,
        description=args.description,
        by=args.by,
        round_num=args.round,
        author=args.author,
        include_chain=not args.no_chain,
        dry_run=args.dry_run,
        carryover_filename=args.carryover_filename,
        ai_filename=args.ai_filename,
    )
    if args.format == "json":
        print(json.dumps(res, ensure_ascii=False, indent=2))
    else:
        print(_format_release_markdown(res))
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Asistente CLI para proyectos e iteraciones con comparador.html v2.0")
    sub = parser.add_subparsers(dest="command", required=True)

    p_list = sub.add_parser("list-iterations", help="Lista las iteraciones del proyecto con su estado y feedback")
    p_list.add_argument("--project", default=".", help="Carpeta raíz del proyecto")
    p_list.add_argument("--format", choices=("md", "json"), default="md", help="Formato de salida")
    p_list.set_defaults(func=cmd_list_iterations)

    p_exp = sub.add_parser("export", help="Fusiona feedback/*.json de una iteración y exporta hilos para IA")
    p_exp.add_argument("--project", default=".", help="Carpeta raíz del proyecto")
    p_exp.add_argument("--iteration", default=None, help="Iteración objetivo (por defecto: la última)")
    p_exp.add_argument("--include-base-open", action="store_true", help="Incluir hilos abiertos de la iteración anterior")
    p_exp.add_argument("--include-resolved", action="store_true", help="Incluir también hilos ya resueltos")
    p_exp.add_argument("--include-approvals", action="store_true", help="Incluir comentarios de categoría aprobado")
    p_exp.add_argument("--no-protocol", action="store_true", help="Omitir bloque de protocolo IA en salida Markdown")
    p_exp.add_argument("--format", choices=("md", "json"), default="md", help="Formato de salida")
    p_exp.add_argument("--out", default=None, help="Archivo de salida opcional")
    p_exp.set_defaults(func=cmd_export)

    p_new = sub.add_parser("new-iteration", help="Crea iteracion_{N+1}/ copiando docs desde --from (sin feedback/)")
    p_new.add_argument("--project", default=".", help="Carpeta raíz del proyecto")
    p_new.add_argument("--from", dest="from_iteration", default=None, help="Iteración origen (por defecto: la última)")
    p_new.add_argument("--status", default="draft", choices=ITERATION_STATUSES, help="Estado inicial de la nueva iteración")
    p_new.add_argument("--prev-status", default=None, help="Opcional: actualizar estado de la iteración origen (ej: changes_requested)")
    p_new.add_argument("--title", default=None, help="Título descriptivo para iteration.json")
    p_new.add_argument("--description", default=None, help="Descripción para iteration.json")
    p_new.add_argument("--by", default="Asistente IA", help="Autor de actualización en iteration.json")
    p_new.set_defaults(func=cmd_new_iteration)

    p_st = sub.add_parser("set-status", help="Actualiza estado y metadatos en iteracion_N/iteration.json")
    p_st.add_argument("--project", default=".", help="Carpeta raíz del proyecto")
    p_st.add_argument("--iteration", default=None, help="Iteración objetivo (por defecto: la última)")
    p_st.add_argument("--status", required=True, choices=ITERATION_STATUSES, help="Nuevo estado")
    p_st.add_argument("--title", default=None, help="Nuevo título opcional")
    p_st.add_argument("--description", default=None, help="Nueva descripción opcional")
    p_st.add_argument("--by", default=None, help="Autor de actualización")
    p_st.set_defaults(func=cmd_set_status)

    p_ai = sub.add_parser("write-ai-feedback", help="Escribe iteracion_N/feedback/feedback_ai_assistant.json")
    p_ai.add_argument("--project", default=".", help="Carpeta raíz del proyecto")
    p_ai.add_argument("--iteration", default=None, help="Iteración objetivo (por defecto: la última)")
    p_ai.add_argument("--replies-json", required=True, help="Archivo JSON con lista de {parentId, text}")
    p_ai.add_argument("--author", default="Asistente IA", help="Nombre de revisor en el JSON de salida")
    p_ai.add_argument("--round", type=int, default=None, help="Número de ronda/iteración opcional para procedencia IA")
    p_ai.add_argument("--filename", default="feedback_ai_assistant.json", help="Nombre del archivo en feedback/")
    p_ai.set_defaults(func=cmd_write_ai_feedback)

    p_app = sub.add_parser("apply-suggestions", help="Aplica deterministamente sugerencias literales en iteracion_N/")
    p_app.add_argument("--project", default=".", help="Carpeta raíz del proyecto")
    p_app.add_argument("--iteration", default=None, help="Iteración objetivo (por defecto: la última)")
    p_app.add_argument("--include-base-open", action="store_true", help="Incluir sugerencias abiertas heredadas de la iteración anterior")
    p_app.add_argument("--dry-run", action="store_true", help="Simula sin modificar archivos en disco")
    p_app.add_argument("--include-resolved", action="store_true", help="Incluir también hilos resueltos")
    p_app.add_argument("--format", choices=("md", "json"), default="md", help="Formato de salida")
    p_app.set_defaults(func=cmd_apply_suggestions)

    p_rean = sub.add_parser("reanchor-feedback", help="Recalcula anclas y renombrados de hilos abiertos hacia iteracion_N/feedback/feedback_carryover.json")
    p_rean.add_argument("--project", default=".", help="Carpeta raíz del proyecto")
    p_rean.add_argument("--from", dest="from_iteration", default=None, help="Iteración origen (por defecto: la anterior a --to)")
    p_rean.add_argument("--to", dest="to_iteration", default=None, help="Iteración destino (por defecto: la última)")
    p_rean.add_argument("--no-chain", action="store_true", help="No arrastrar cadena de iteraciones previas (solo leer --from)")
    p_rean.add_argument("--dry-run", action="store_true", help="Simula sin escribir feedback_carryover.json")
    p_rean.add_argument("--filename", default=DEFAULT_CARRYOVER_FILENAME, help="Nombre del archivo de carry-over en feedback/")
    p_rean.add_argument("--format", choices=("md", "json"), default="md", help="Formato de salida")
    p_rean.set_defaults(func=cmd_reanchor_feedback)

    p_rel = sub.add_parser("release-iteration", help="Publica iteracion_N: recalcula hilos abiertos, escribe respuestas IA y actualiza estados")
    p_rel.add_argument("--project", default=".", help="Carpeta raíz del proyecto")
    p_rel.add_argument("--from", dest="from_iteration", default=None, help="Iteración origen (por defecto: la anterior a --to)")
    p_rel.add_argument("--to", dest="to_iteration", default=None, help="Iteración destino (por defecto: la última)")
    p_rel.add_argument("--replies-json", default=None, help="Archivo JSON opcional con lista de {parentId, text}")
    p_rel.add_argument("--status", default="in_review", choices=ITERATION_STATUSES, help="Estado de la iteración publicada")
    p_rel.add_argument("--prev-status", default=None, choices=ITERATION_STATUSES, help="Estado opcional para la iteración anterior")
    p_rel.add_argument("--title", default=None, help="Título opcional para iteration.json")
    p_rel.add_argument("--description", default=None, help="Descripción opcional para iteration.json")
    p_rel.add_argument("--by", default="Asistente IA", help="Autor de actualización en iteration.json")
    p_rel.add_argument("--author", default="Asistente IA", help="Autor de las respuestas IA")
    p_rel.add_argument("--round", type=int, default=None, help="Número de ronda opcional para procedencia IA")
    p_rel.add_argument("--no-chain", action="store_true", help="No arrastrar cadena de iteraciones previas")
    p_rel.add_argument("--dry-run", action="store_true", help="Simula sin modificar archivos")
    p_rel.add_argument("--carryover-filename", default=DEFAULT_CARRYOVER_FILENAME, help="Nombre del archivo de carry-over")
    p_rel.add_argument("--ai-filename", default="feedback_ai_assistant.json", help="Nombre del archivo de respuestas IA")
    p_rel.add_argument("--format", choices=("md", "json"), default="md", help="Formato de salida")
    p_rel.set_defaults(func=cmd_release_iteration)

    return parser


def main(argv: list[str] | None = None) -> int:
    _configure_stdio()
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        return int(args.func(args))
    except ValueError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
