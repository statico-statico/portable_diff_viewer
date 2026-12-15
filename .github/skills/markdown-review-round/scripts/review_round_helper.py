#!/usr/bin/env python3
"""Helper CLI for formal Markdown review rounds with comparador.html.

Standard library only (Python 3.9+).
Subcommands:
  export             Merge feedback/*.json and emit open threads for AI revision.
  rotate             Rotate despues/ -> antes/ in place (or --dry-run to despues_2/).
  write-ai-feedback  Write feedback/feedback_ai_assistant.json (schema 1.2) replies.
"""

from __future__ import annotations

import argparse
import datetime as _dt
import json
import os
import shutil
import stat
import sys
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


def _configure_stdio() -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8")
            except Exception:
                pass


def _utc_iso_now() -> str:
    return _dt.datetime.now(_dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def _is_symlink_or_junction(path: Path) -> bool:
    """Return True if path is a symlink, Windows junction, or reparse point."""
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
    """Fail closed if root_dir or any descendant is a symlink or junction."""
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


def _load_merged_feedback(feedback_dir: Path) -> dict[str, Any]:
    """Load and merge all feedback/*.json using comparator.html rules."""
    comments_by_id: dict[str, dict[str, Any]] = {}
    resolutions: dict[str, dict[str, Any]] = {}
    deleted_ids: set[str] = set()
    reviewed_paths: set[str] = set()
    source_files: list[str] = []

    if feedback_dir.is_dir() and not _is_symlink_or_junction(feedback_dir):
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
                    "author": str(inc.get("author") or reviewer_default),
                    "text": str(inc.get("text") or ""),
                    "createdAt": str(inc.get("createdAt") or ""),
                    "updatedAt": str(inc.get("updatedAt") or inc.get("createdAt") or ""),
                }
                existing = comments_by_id.get(cid)
                if existing is None or norm["updatedAt"] > existing["updatedAt"]:
                    comments_by_id[cid] = norm

    # Purge deletedIds tombstones
    for did in deleted_ids:
        comments_by_id.pop(did, None)

    return {
        "commentsById": comments_by_id,
        "resolutions": resolutions,
        "deletedIds": sorted(deleted_ids),
        "reviewedPaths": sorted(reviewed_paths),
        "sourceFiles": source_files,
    }


def _build_export_payload(
    merged: dict[str, Any],
    *,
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
        items = sorted(
            by_file[fp],
            key=lambda c: (SEVERITY_RANK.get(c["category"], 9), c["lineNumber"] or 0),
        )
        threads = []
        for c in items:
            anch = c.get("anchor") or {}
            quote = anch.get("quote") if isinstance(anch.get("quote"), dict) else None
            sug = c.get("suggestion")
            threads.append(
                {
                    "commentId": c["id"],
                    "category": c["category"],
                    "severity": SEVERITY_TAG.get(c["category"], c["category"].upper()),
                    "resolved": resolutions.get(c["id"], {}).get("status") == "resolved",
                    "author": c["author"],
                    "scope": c["scope"],
                    "side": c["side"],
                    "lineNumber": c["lineNumber"],
                    "sectionHeading": anch.get("sectionHeading") or "",
                    "exactText": anch.get("exactText") or c.get("excerpt") or "",
                    "quote": quote,
                    "contextBefore": anch.get("contextBefore") or "",
                    "contextAfter": anch.get("contextAfter") or "",
                    "text": c["text"],
                    "suggestion": sug,
                    "replies": [
                        {
                            "id": rp["id"],
                            "author": rp["author"],
                            "text": rp["text"],
                            "createdAt": rp["createdAt"],
                        }
                        for rp in replies_by_parent.get(c["id"], [])
                    ],
                }
            )
        structured_files.append({"file": fp, "threads": threads})

    return {
        "schemaVersion": "1.2",
        "generatedAt": _utc_iso_now(),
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
        f"**Fecha:** {pack['generatedAt'][:10]}",
        f"**Hilos incluidos:** {pack['totalThreads']}" + (" (solo pendientes)" if pack["onlyOpen"] else " (todos)"),
        "",
    ]
    if include_protocol:
        lines.extend(
            [
                "## Protocolo para el Asistente IA",
                "",
                "1. Aplica los cambios solicitados en hilos **BLOQUEANTE** y **SUGERENCIA** sobre `despues/` (o `despues_2/` en `--dry-run`).",
                "2. Cuando exista **Cambio propuesto (`originalText` -> `proposedText`)**, prioriza esa redacción salvo indicación contraria en el hilo.",
                "3. **No inventes respuestas** a los hilos **DUDA**: repórtalos para decisión humana.",
                "4. Escribe `feedback/feedback_ai_assistant.json` (`schemaVersion: \"1.2\"`) con respuestas `parentId` sin marcar `resolutions` como `resolved`.",
                "",
            ]
        )

    if not pack["files"]:
        lines.append("_No hay hilos pendientes que requieran acción._")
        return "\n".join(lines)

    for f_obj in pack["files"]:
        lines.extend([f"## 📄 `{f_obj['file']}`", ""])
        for th in f_obj["threads"]:
            loc = (
                f"Línea {th['lineNumber']}" + (" (antes)" if th["side"] == "before" else "")
                if th["lineNumber"]
                else "Nivel archivo"
            )
            lines.append(f"### [{th['severity']}] `{th['commentId']}` · {loc} · por **{th['author']}**")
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


def cmd_export(args: argparse.Namespace) -> int:
    root = Path(args.root).resolve()
    merged = _load_merged_feedback(root / "feedback")
    pack = _build_export_payload(
        merged,
        only_open=not args.include_resolved,
        include_approvals=args.include_approvals,
    )
    if args.format == "json":
        output = json.dumps(pack, ensure_ascii=False, indent=2)
    else:
        output = _format_export_markdown(pack, include_protocol=not args.no_protocol)

    if args.out:
        out_path = Path(args.out)
        if not out_path.is_absolute():
            out_path = root / out_path
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(output + "\n", encoding="utf-8")
        print(f"Exportado ({pack['totalThreads']} hilos) en {out_path}")
    else:
        print(output)
    return 0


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


def _copy_tree_clean(src: Path, dst: Path) -> int:
    _assert_no_symlinks_in_tree(src)
    if _is_symlink_or_junction(dst):
        raise ValueError(f"Se rechazó el destino enlazado: '{dst}'.")
    if dst.exists():
        _assert_no_symlinks_in_tree(dst)
        shutil.rmtree(dst)

    dst.mkdir(parents=True, exist_ok=True)
    copied = 0
    for cur_root, dirs, files in os.walk(src, followlinks=False):
        cur_path = Path(cur_root)
        rel = cur_path.relative_to(src)
        target_dir = dst / rel
        target_dir.mkdir(parents=True, exist_ok=True)

        for d in dirs:
            dp = cur_path / d
            if _is_symlink_or_junction(dp):
                raise ValueError(f"Se rechazó la carpeta enlazada: '{dp}'.")
            (target_dir / d).mkdir(parents=True, exist_ok=True)

        for f in files:
            sf = cur_path / f
            df = target_dir / f
            _copy_regular_file_no_follow(sf, df)
            copied += 1

    return copied


def cmd_rotate(args: argparse.Namespace) -> int:
    root = Path(args.root).resolve()
    before_dir = root / "antes"
    after_dir = root / "despues"
    dry_dir = root / "despues_2"

    if _is_symlink_or_junction(after_dir):
        print(f"Error: '{after_dir}' es un enlace simbólico o junction y no se permite.", file=sys.stderr)
        return 1

    if not after_dir.is_dir():
        print(f"Error: no existe la carpeta '{after_dir}'.", file=sys.stderr)
        return 1

    try:
        if args.dry_run:
            count = _copy_tree_clean(after_dir, dry_dir)
            print(f"[dry-run] Copiados {count} archivos de despues/ -> despues_2/ (antes/ y despues/ intactos).")
            return 0

        if args.archive and before_dir.is_dir():
            if _is_symlink_or_junction(before_dir):
                print(f"Error: '{before_dir}' es un enlace simbólico o junction y no se permite.", file=sys.stderr)
                return 1
            archive_base = Path(args.archive)
            if not archive_base.is_absolute():
                archive_base = root / archive_base
            if _is_symlink_or_junction(archive_base):
                print(f"Error: '{archive_base}' es un enlace simbólico o junction y no se permite.", file=sys.stderr)
                return 1
            stamp = _dt.datetime.now().strftime("ronda_%Y%m%d_%H%M%S")
            arch_dest = archive_base / stamp
            arch_dest.parent.mkdir(parents=True, exist_ok=True)
            arch_count = _copy_tree_clean(before_dir, arch_dest)
            print(f"Archivada versión anterior antes/ ({arch_count} archivos) en {arch_dest}.")

        rotated_count = _copy_tree_clean(after_dir, before_dir)
        print(f"Rotación completada: despues/ -> antes/ ({rotated_count} archivos). Ya puedes editar la nueva versión en despues/.")
        return 0
    except ValueError as exc:
        print(f"Error de seguridad: {exc}", file=sys.stderr)
        return 1


def cmd_write_ai_feedback(args: argparse.Namespace) -> int:
    root = Path(args.root).resolve()
    feedback_dir = root / "feedback"
    feedback_dir.mkdir(parents=True, exist_ok=True)

    replies_path = Path(args.replies_json)
    if not replies_path.is_absolute():
        replies_path = root / replies_path
    raw_replies = json.loads(replies_path.read_text(encoding="utf-8-sig"))
    if isinstance(raw_replies, dict) and isinstance(raw_replies.get("replies"), list):
        reply_specs = raw_replies["replies"]
    elif isinstance(raw_replies, list):
        reply_specs = raw_replies
    else:
        print("Error: --replies-json debe ser una lista JSON o un objeto con clave 'replies'.", file=sys.stderr)
        return 1

    merged = _load_merged_feedback(feedback_dir)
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

    for idx, spec in enumerate(reply_specs):
        if not isinstance(spec, dict):
            continue
        pid = str(spec.get("parentId") or "").strip()
        text = str(spec.get("text") or "").strip()
        if not pid or not text:
            continue
        parent = parents_by_id.get(pid)
        if parent is None:
            print(f"Aviso: parentId '{pid}' no encontrado en feedback/*.json; se omitirá.", file=sys.stderr)
            continue

        cid = str(spec.get("id") or f"cmt_ai_{_dt.datetime.now(_dt.timezone.utc).strftime('%Y%m%d%H%M%S')}_{idx}_{pid[-6:]}")
        created = str(spec.get("createdAt") or (by_id[cid]["createdAt"] if cid in by_id else now))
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
        "reportMeta": {"title": "Respuestas de revisión IA"},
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


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Asistente CLI para rondas de revisión Markdown con comparador.html")
    sub = parser.add_subparsers(dest="command", required=True)

    p_exp = sub.add_parser("export", help="Fusiona feedback/*.json y exporta hilos para IA")
    p_exp.add_argument("--root", default=".", help="Carpeta raíz del paquete de revisión")
    p_exp.add_argument("--include-resolved", action="store_true", help="Incluir también hilos ya resueltos")
    p_exp.add_argument("--include-approvals", action="store_true", help="Incluir comentarios de categoría aprobado")
    p_exp.add_argument("--no-protocol", action="store_true", help="Omitir bloque de protocolo IA en salida Markdown")
    p_exp.add_argument("--format", choices=("md", "json"), default="md", help="Formato de salida")
    p_exp.add_argument("--out", default=None, help="Archivo de salida opcional")
    p_exp.set_defaults(func=cmd_export)

    p_rot = sub.add_parser("rotate", help="Rota versiones: despues/ -> antes/ (o --dry-run a despues_2/)")
    p_rot.add_argument("--root", default=".", help="Carpeta raíz del paquete de revisión")
    p_rot.add_argument("--dry-run", action="store_true", help="Copia despues/ a despues_2/ sin tocar antes/ ni despues/")
    p_rot.add_argument("--archive", default=None, help="Carpeta donde archivar la versión anterior antes/ (ej: historial)")
    p_rot.set_defaults(func=cmd_rotate)

    p_ai = sub.add_parser("write-ai-feedback", help="Genera feedback/feedback_ai_assistant.json con respuestas parentId")
    p_ai.add_argument("--root", default=".", help="Carpeta raíz del paquete de revisión")
    p_ai.add_argument("--replies-json", required=True, help="Archivo JSON con lista de {parentId, text}")
    p_ai.add_argument("--author", default="Asistente IA", help="Nombre de revisor en el JSON de salida")
    p_ai.add_argument("--filename", default="feedback_ai_assistant.json", help="Nombre del archivo en feedback/")
    p_ai.set_defaults(func=cmd_write_ai_feedback)

    return parser


def main(argv: list[str] | None = None) -> int:
    _configure_stdio()
    parser = build_parser()
    args = parser.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
