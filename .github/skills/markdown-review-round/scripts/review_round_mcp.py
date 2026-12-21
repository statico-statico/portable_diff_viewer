#!/usr/bin/env python3
"""Zero-dependency local MCP server (stdio JSON-RPC 2.0) for Markdown review iterations (v2.0).

Standard library only (Python 3.9+). Wraps review_round_helper.py so AI coding
agents (Claude Code, Cursor, Antigravity, Codex) can inspect iterations, read
open threads and diffs, apply literal suggestions, write AI replies with
provenance, create new iterations, and update iteration statuses.
"""

from __future__ import annotations

import argparse
import difflib
import io
import json
import sys
import tempfile
from pathlib import Path
from typing import Any

SCRIPTS_DIR = Path(__file__).resolve().parent
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import review_round_helper as helper  # noqa: E402

SERVER_INFO = {
    "name": "markdown-review-round",
    "version": "2.0.0",
}

TOOLS = [
    {
        "name": "list_iterations",
        "description": "List all iterations (iteracion_1, iteracion_2, ...) of a project with status, docs, and feedback counts.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project": {"type": "string", "description": "Project root directory (default '.')"},
                "format": {"type": "string", "enum": ["json", "md"], "default": "json"},
            },
        },
    },
    {
        "name": "list_open_threads",
        "description": "Merge feedback/*.json for an iteration (optionally + open threads from base iteration) and return threads grouped by file.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project": {"type": "string", "description": "Project root directory (default '.')"},
                "iteration": {"type": "string", "description": "Target iteration id (defaults to latest)"},
                "include_base_open": {"type": "boolean", "default": True},
                "include_resolved": {"type": "boolean", "default": False},
                "include_approvals": {"type": "boolean", "default": False},
                "format": {"type": "string", "enum": ["json", "md"], "default": "json"},
            },
        },
    },
    {
        "name": "get_file_diff",
        "description": "Return a unified diff between two iterations (base_iteration -> target_iteration) for a specific file path.",
        "inputSchema": {
            "type": "object",
            "required": ["file_path"],
            "properties": {
                "project": {"type": "string", "description": "Project root directory (default '.')"},
                "file_path": {"type": "string", "description": "Relative document path inside the iteration"},
                "base_iteration": {"type": "string", "description": "Base iteration id (defaults to previous iteration)"},
                "target_iteration": {"type": "string", "description": "Target iteration id (defaults to latest)"},
            },
        },
    },
    {
        "name": "apply_suggestions",
        "description": "Deterministically apply literal suggestion.originalText -> proposedText edits in an iteration folder.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project": {"type": "string", "description": "Project root directory (default '.')"},
                "iteration": {"type": "string", "description": "Target iteration id (defaults to latest)"},
                "include_base_open": {"type": "boolean", "default": False},
                "dry_run": {"type": "boolean", "default": False},
                "include_resolved": {"type": "boolean", "default": False},
            },
        },
    },
    {
        "name": "reply_thread",
        "description": "Write threaded AI replies (origin='ai', resolutions={}) to <iteration>/feedback/feedback_ai_assistant.json.",
        "inputSchema": {
            "type": "object",
            "required": ["replies"],
            "properties": {
                "project": {"type": "string", "description": "Project root directory (default '.')"},
                "iteration": {"type": "string", "description": "Target iteration id (defaults to latest)"},
                "replies": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "required": ["parentId", "text"],
                        "properties": {
                            "parentId": {"type": "string"},
                            "text": {"type": "string"},
                            "id": {"type": "string"},
                            "round": {"type": "integer"},
                        },
                    },
                },
                "author": {"type": "string", "default": "Asistente IA"},
                "round": {"type": "integer"},
                "filename": {"type": "string", "default": "feedback_ai_assistant.json"},
            },
        },
    },
    {
        "name": "new_iteration",
        "description": "Create iteracion_{N+1}/ copying documents (excluding feedback/ and iteration.json) from --from (default: latest).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project": {"type": "string", "description": "Project root directory (default '.')"},
                "from_iteration": {"type": "string", "description": "Source iteration id (defaults to latest)"},
                "status": {"type": "string", "enum": list(helper.ITERATION_STATUSES), "default": "draft"},
                "prev_status": {"type": "string", "enum": list(helper.ITERATION_STATUSES)},
                "title": {"type": "string"},
                "description": {"type": "string"},
                "by": {"type": "string", "default": "Asistente IA"},
            },
        },
    },
    {
        "name": "set_iteration_status",
        "description": "Update status, title, or description in <iteration>/iteration.json.",
        "inputSchema": {
            "type": "object",
            "required": ["status"],
            "properties": {
                "project": {"type": "string", "description": "Project root directory (default '.')"},
                "iteration": {"type": "string", "description": "Target iteration id (defaults to latest)"},
                "status": {"type": "string", "enum": list(helper.ITERATION_STATUSES)},
                "title": {"type": "string"},
                "description": {"type": "string"},
                "by": {"type": "string", "default": "Asistente IA"},
            },
        },
    },
    {
        "name": "reanchor_feedback",
        "description": "Re-anchor open feedback threads (including renames and multi-iteration chains) from an earlier iteration into <to_iteration>/feedback/feedback_carryover.json with resolutions={}.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project": {"type": "string", "description": "Project root directory (default '.')"},
                "from_iteration": {"type": "string", "description": "Source iteration id (defaults to previous iteration)"},
                "to_iteration": {"type": "string", "description": "Target iteration id (defaults to latest)"},
                "include_chain": {"type": "boolean", "default": True},
                "dry_run": {"type": "boolean", "default": False},
                "filename": {"type": "string", "default": "feedback_carryover.json"},
            },
        },
    },
    {
        "name": "release_iteration",
        "description": "Atomically release an iteration: re-anchor open threads into feedback_carryover.json, optionally write AI replies with origin='ai', and update iteration.json status(es).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project": {"type": "string", "description": "Project root directory (default '.')"},
                "from_iteration": {"type": "string", "description": "Source iteration id (defaults to previous iteration)"},
                "to_iteration": {"type": "string", "description": "Target iteration id (defaults to latest)"},
                "replies": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "required": ["parentId", "text"],
                        "properties": {
                            "parentId": {"type": "string"},
                            "text": {"type": "string"},
                            "id": {"type": "string"},
                            "round": {"type": "integer"},
                        },
                    },
                },
                "status": {"type": "string", "enum": list(helper.ITERATION_STATUSES), "default": "in_review"},
                "prev_status": {"type": "string", "enum": list(helper.ITERATION_STATUSES)},
                "title": {"type": "string"},
                "description": {"type": "string"},
                "by": {"type": "string", "default": "Asistente IA"},
                "author": {"type": "string", "default": "Asistente IA"},
                "round": {"type": "integer"},
                "include_chain": {"type": "boolean", "default": True},
                "dry_run": {"type": "boolean", "default": False},
            },
        },
    },
]


def _resolve_safe_project(raw_project: str | None) -> Path:
    proj = Path(raw_project or ".").resolve()
    if helper._is_symlink_or_junction(proj):
        raise ValueError(f"Project directory cannot be a symlink or junction: {proj}")
    if not proj.is_dir():
        raise ValueError(f"Project directory does not exist: {proj}")
    return proj


def _read_safe_text_if_exists(base_dir: Path, rel_path: str) -> str:
    clean_rel = str(rel_path or "").replace("\\", "/").lstrip("/")
    if not clean_rel:
        raise ValueError("file_path cannot be empty")
    candidate = base_dir / clean_rel
    if helper._is_symlink_or_junction(candidate) or not helper._is_within_dir(base_dir, candidate):
        raise ValueError(f"Unsafe file path: {rel_path}")
    if not candidate.is_file():
        return ""
    return candidate.read_bytes().decode("utf-8-sig").replace("\r\n", "\n").replace("\r", "\n")


def _capture_cmd(fn, ns: argparse.Namespace) -> tuple[int, str]:
    buf = io.StringIO()
    old_stdout = sys.stdout
    try:
        sys.stdout = buf
        rc = fn(ns)
    finally:
        sys.stdout = old_stdout
    return int(rc), buf.getvalue().strip()


def tool_list_iterations(args: dict[str, Any]) -> str:
    proj = _resolve_safe_project(args.get("project"))
    ns = argparse.Namespace(project=str(proj), format=args.get("format", "json"))
    rc, out = _capture_cmd(helper.cmd_list_iterations, ns)
    if rc != 0:
        raise ValueError(out or "Failed to list iterations")
    return out


def tool_list_open_threads(args: dict[str, Any]) -> str:
    proj = _resolve_safe_project(args.get("project"))
    ns = argparse.Namespace(
        project=str(proj),
        iteration=args.get("iteration"),
        include_base_open=bool(args.get("include_base_open", True)),
        include_resolved=bool(args.get("include_resolved", False)),
        include_approvals=bool(args.get("include_approvals", False)),
        no_protocol=False,
        format=args.get("format", "json"),
        out=None,
    )
    rc, out = _capture_cmd(helper.cmd_export, ns)
    if rc != 0:
        raise ValueError(out or "Failed to export open threads")
    return out


def tool_get_file_diff(args: dict[str, Any]) -> str:
    proj = _resolve_safe_project(args.get("project"))
    file_path = str(args.get("file_path") or "")
    iterations = helper._discover_iterations(proj)
    target = helper._resolve_iteration(iterations, args.get("target_iteration"))

    base_arg = args.get("base_iteration")
    if base_arg:
        base = helper._resolve_iteration(iterations, base_arg)
    else:
        idx = next(i for i, x in enumerate(iterations) if x["id"] == target["id"])
        base = iterations[idx - 1] if idx > 0 else None

    old_text = _read_safe_text_if_exists(base["path"], file_path) if base else ""
    new_text = _read_safe_text_if_exists(target["path"], file_path)
    diff_lines = list(
        difflib.unified_diff(
            old_text.splitlines(),
            new_text.splitlines(),
            fromfile=f"{base['id']}/{file_path}" if base else "/dev/null",
            tofile=f"{target['id']}/{file_path}",
            lineterm="",
        )
    )
    return "\n".join(diff_lines) if diff_lines else f"No differences for {file_path}"


def tool_apply_suggestions(args: dict[str, Any]) -> str:
    proj = _resolve_safe_project(args.get("project"))
    summary = helper.apply_suggestions_to_project(
        proj,
        iteration=args.get("iteration"),
        include_base_open=bool(args.get("include_base_open", False)),
        dry_run=bool(args.get("dry_run", False)),
        include_resolved=bool(args.get("include_resolved", False)),
    )
    return json.dumps(summary, ensure_ascii=False, indent=2)


def tool_reply_thread(args: dict[str, Any]) -> str:
    proj = _resolve_safe_project(args.get("project"))
    replies = args.get("replies")
    if not isinstance(replies, list):
        raise ValueError("'replies' must be a list of {parentId, text}")
    with tempfile.NamedTemporaryFile("w", suffix=".json", encoding="utf-8", delete=False) as tf:
        json.dump(replies, tf, ensure_ascii=False)
        tmp_path = Path(tf.name)
    try:
        ns = argparse.Namespace(
            project=str(proj),
            iteration=args.get("iteration"),
            replies_json=str(tmp_path),
            author=str(args.get("author") or "Asistente IA"),
            round=args.get("round"),
            filename=str(args.get("filename") or "feedback_ai_assistant.json"),
        )
        rc, out = _capture_cmd(helper.cmd_write_ai_feedback, ns)
    finally:
        tmp_path.unlink(missing_ok=True)
    if rc != 0:
        raise ValueError(out or "Failed to write AI replies")
    return json.dumps({"ok": True, "message": out}, ensure_ascii=False, indent=2)


def tool_new_iteration(args: dict[str, Any]) -> str:
    proj = _resolve_safe_project(args.get("project"))
    ns = argparse.Namespace(
        project=str(proj),
        from_iteration=args.get("from_iteration"),
        status=str(args.get("status") or "draft"),
        prev_status=args.get("prev_status"),
        title=args.get("title"),
        description=args.get("description"),
        by=str(args.get("by") or "Asistente IA"),
    )
    rc, out = _capture_cmd(helper.cmd_new_iteration, ns)
    if rc != 0:
        raise ValueError(out or "Failed to create new iteration")
    return json.dumps({"ok": True, "message": out}, ensure_ascii=False, indent=2)


def tool_set_iteration_status(args: dict[str, Any]) -> str:
    proj = _resolve_safe_project(args.get("project"))
    ns = argparse.Namespace(
        project=str(proj),
        iteration=args.get("iteration"),
        status=str(args.get("status") or ""),
        title=args.get("title"),
        description=args.get("description"),
        by=str(args.get("by") or "Asistente IA"),
    )
    rc, out = _capture_cmd(helper.cmd_set_status, ns)
    if rc != 0:
        raise ValueError(out or "Failed to update iteration status")
    return json.dumps({"ok": True, "message": out}, ensure_ascii=False, indent=2)


def tool_reanchor_feedback(args: dict[str, Any]) -> str:
    proj = _resolve_safe_project(args.get("project"))
    summary = helper.reanchor_feedback_between_iterations(
        proj,
        from_iteration=args.get("from_iteration"),
        to_iteration=args.get("to_iteration"),
        include_chain=bool(args.get("include_chain", True)),
        dry_run=bool(args.get("dry_run", False)),
        filename=str(args.get("filename") or helper.DEFAULT_CARRYOVER_FILENAME),
    )
    return json.dumps(summary, ensure_ascii=False, indent=2)


def tool_release_iteration(args: dict[str, Any]) -> str:
    proj = _resolve_safe_project(args.get("project"))
    res = helper.release_iteration(
        proj,
        from_iteration=args.get("from_iteration"),
        to_iteration=args.get("to_iteration"),
        replies_list=args.get("replies") if isinstance(args.get("replies"), list) else None,
        status=str(args.get("status") or "in_review"),
        prev_status=args.get("prev_status"),
        title=args.get("title"),
        description=args.get("description"),
        by=str(args.get("by") or "Asistente IA"),
        author=str(args.get("author") or "Asistente IA"),
        round_num=args.get("round"),
        include_chain=bool(args.get("include_chain", True)),
        dry_run=bool(args.get("dry_run", False)),
    )
    return json.dumps(res, ensure_ascii=False, indent=2)


TOOL_DISPATCH = {
    "list_iterations": tool_list_iterations,
    "list_open_threads": tool_list_open_threads,
    "get_file_diff": tool_get_file_diff,
    "apply_suggestions": tool_apply_suggestions,
    "reply_thread": tool_reply_thread,
    "new_iteration": tool_new_iteration,
    "set_iteration_status": tool_set_iteration_status,
    "reanchor_feedback": tool_reanchor_feedback,
    "release_iteration": tool_release_iteration,
}


def handle_jsonrpc_message(msg: dict[str, Any]) -> dict[str, Any] | None:
    method = msg.get("method")
    req_id = msg.get("id")
    params = msg.get("params") or {}

    if method == "notifications/initialized" or (req_id is None and str(method).startswith("notifications/")):
        return None

    if method == "initialize":
        client_ver = params.get("protocolVersion") or "2024-11-05"
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": client_ver,
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": SERVER_INFO,
            },
        }

    if method == "ping":
        return {"jsonrpc": "2.0", "id": req_id, "result": {}}

    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": req_id, "result": {"tools": TOOLS}}

    if method == "tools/call":
        name = params.get("name")
        arguments = params.get("arguments") or {}
        fn = TOOL_DISPATCH.get(name)
        if fn is None:
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "error": {"code": -32601, "message": f"Unknown tool: {name}"},
            }
        try:
            text_out = fn(arguments)
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": text_out}],
                    "isError": False,
                },
            }
        except Exception as exc:
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": f"Error: {exc}"}],
                    "isError": True,
                },
            }

    if req_id is not None:
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "error": {"code": -32601, "message": f"Method not found: {method}"},
        }
    return None


def _read_message(stdin_buf: io.BufferedReader) -> tuple[dict[str, Any] | None, bool]:
    while True:
        first_line = stdin_buf.readline()
        if not first_line:
            return None, False
        stripped = first_line.strip()
        if not stripped:
            continue
        if stripped.lower().startswith(b"content-length:"):
            length = int(stripped.split(b":", 1)[1].strip())
            while True:
                hdr = stdin_buf.readline()
                if not hdr or hdr in (b"\r\n", b"\n"):
                    break
            body = stdin_buf.read(length)
            if not body:
                return None, True
            return json.loads(body.decode("utf-8")), True
        return json.loads(stripped.decode("utf-8")), False


def _write_message(stdout_buf: io.BufferedWriter, payload: dict[str, Any], framed: bool) -> None:
    raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    if framed:
        header = f"Content-Length: {len(raw)}\r\n\r\n".encode("ascii")
        stdout_buf.write(header + raw)
    else:
        stdout_buf.write(raw + b"\n")
    stdout_buf.flush()


def main() -> int:
    stdin_buf = sys.stdin.buffer
    stdout_buf = sys.stdout.buffer
    while True:
        try:
            msg, framed = _read_message(stdin_buf)
        except Exception as exc:
            print(f"[review_round_mcp] Parse error: {exc}", file=sys.stderr)
            continue
        if msg is None:
            break
        resp = handle_jsonrpc_message(msg)
        if resp is not None:
            _write_message(stdout_buf, resp, framed)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
