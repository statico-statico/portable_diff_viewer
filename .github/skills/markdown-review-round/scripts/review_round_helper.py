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


def _load_merged_feedback(feedback_dir: Path | None) -> dict[str, Any]:
    comments_by_id: dict[str, dict[str, Any]] = {}
    resolutions: dict[str, dict[str, Any]] = {}
    deleted_ids: set[str] = set()
    reviewed_paths: set[str] = set()
    source_files: list[str] = []

    if feedback_dir and feedback_dir.is_dir() and not _is_symlink_or_junction(feedback_dir):
        json_paths: list[Path] = []
        for cur_root, dirs, files in os.walk(feedback_dir, followlinks=False):
            cur_path = Path(cur_root)
            dirs[:] = sorted(d for d in dirs if not _is_symlink_or_junction(cur_path / d))
            for fname in sorted(files):
                if not fname.lower().endswith(".json"):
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
                existing = comments_by_id.get(cid)
                if existing is None or norm["updatedAt"] > existing["updatedAt"]:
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
