#!/usr/bin/env python3
"""Zero-dependency local MCP server (stdio JSON-RPC 2.0) for Markdown review rounds.

Standard library only (Python 3.9+). Wraps review_round_helper.py so AI coding
agents (Claude Code, Cursor, Antigravity, Codex) can read open threads, inspect
diffs, apply literal suggestions, write AI replies with provenance, and rotate
review rounds directly without pasting prompts.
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
    "version": "1.1.0",
}

TOOLS = [
    {
        "name": "list_open_threads",
        "description": "Merge feedback/*.json and return open review threads grouped by file and severity.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "root": {"type": "string", "description": "Review bundle root directory (default '.')"},
                "include_resolved": {"type": "boolean", "default": False},
                "include_approvals": {"type": "boolean", "default": False},
                "format": {"type": "string", "enum": ["json", "md"], "default": "json"},
            },
        },
    },
    {
        "name": "get_file_diff",
        "description": "Return a unified diff between before_dir and after_dir for a specific relative file path.",
        "inputSchema": {
            "type": "object",
            "required": ["file_path"],
            "properties": {
                "root": {"type": "string", "description": "Review bundle root directory (default '.')"},
                "file_path": {"type": "string", "description": "Relative document path (e.g. politica-vacaciones.md)"},
                "before_dir": {"type": "string", "default": "antes"},
                "after_dir": {"type": "string", "default": "despues"},
            },
        },
    },
    {
        "name": "apply_suggestions",
        "description": "Deterministically apply literal suggestion.originalText -> proposedText edits in despues/ or despues_2/.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "root": {"type": "string", "description": "Review bundle root directory (default '.')"},
                "target": {"type": "string", "enum": ["despues", "despues_2"], "default": "despues"},
                "dry_run": {"type": "boolean", "default": False},
                "include_resolved": {"type": "boolean", "default": False},
            },
        },
    },
    {
        "name": "reply_thread",
        "description": "Write threaded AI replies (origin='ai', resolutions={}) to feedback/feedback_ai_assistant.json.",
        "inputSchema": {
            "type": "object",
            "required": ["replies"],
            "properties": {
                "root": {"type": "string", "description": "Review bundle root directory (default '.')"},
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
        "name": "rotate_round",
        "description": "Rotate review folders: despues/ -> antes/ (with optional archive) or --dry-run to despues_2/.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "root": {"type": "string", "description": "Review bundle root directory (default '.')"},
                "dry_run": {"type": "boolean", "default": False},
                "archive": {"type": "string", "description": "Optional archive folder (e.g. 'historial')"},
            },
        },
    },
]


def _resolve_safe_root(raw_root: str | None) -> Path:
    root = Path(raw_root or ".").resolve()
    if helper._is_symlink_or_junction(root):
        raise ValueError(f"Root directory cannot be a symlink or junction: {root}")
    if not root.is_dir():
        raise ValueError(f"Root directory does not exist: {root}")
    return root


def _read_safe_text_if_exists(base_dir: Path, rel_path: str) -> str:
    clean_rel = rel_path.replace("\\", "/").lstrip("/")
    if not clean_rel or ".." in Path(clean_rel).parts:
        raise ValueError(f"Invalid relative file_path: '{rel_path}'")
    if helper._is_symlink_or_junction(base_dir):
        raise ValueError(f"Folder cannot be a symlink or junction: {base_dir}")
    candidate = base_dir / clean_rel
    if helper._is_symlink_or_junction(candidate) or not helper._is_within_dir(base_dir, candidate):
        raise ValueError(f"Unsafe file path: '{candidate}'")
    if not candidate.is_file():
        return ""
    return candidate.read_text(encoding="utf-8-sig")


def tool_list_open_threads(args: dict[str, Any]) -> str:
    root = _resolve_safe_root(args.get("root"))
    merged = helper._load_merged_feedback(root / "feedback")
    pack = helper._build_export_payload(
        merged,
        only_open=not bool(args.get("include_resolved", False)),
        include_approvals=bool(args.get("include_approvals", False)),
    )
    if args.get("format") == "md":
        return helper._format_export_markdown(pack, include_protocol=True)
    return json.dumps(pack, ensure_ascii=False, indent=2)


def tool_get_file_diff(args: dict[str, Any]) -> str:
    root = _resolve_safe_root(args.get("root"))
    file_path = str(args.get("file_path") or "").strip()
    if not file_path:
        raise ValueError("Missing required parameter: file_path")
    before_name = str(args.get("before_dir") or "antes").strip()
    after_name = str(args.get("after_dir") or "despues").strip()
    allowed_dirs = {"antes", "despues", "despues_2"}
    if before_name not in allowed_dirs or after_name not in allowed_dirs:
        raise ValueError("before_dir and after_dir must be one of: antes, despues, despues_2")

    before_dir = root / before_name
    after_dir = root / after_name
    old_text = _read_safe_text_if_exists(before_dir, file_path) if before_dir.exists() else ""
    new_text = _read_safe_text_if_exists(after_dir, file_path) if after_dir.exists() else ""

    diff_lines = list(
        difflib.unified_diff(
            old_text.splitlines(keepends=True),
            new_text.splitlines(keepends=True),
            fromfile=f"{before_name}/{file_path}",
            tofile=f"{after_name}/{file_path}",
        )
    )
    diff_text = "".join(diff_lines)
    return json.dumps(
        {
            "file": file_path,
            "beforeDir": before_name,
            "afterDir": after_name,
            "hasChanges": bool(diff_text),
            "unifiedDiff": diff_text,
        },
        ensure_ascii=False,
        indent=2,
    )


def tool_apply_suggestions(args: dict[str, Any]) -> str:
    root = _resolve_safe_root(args.get("root"))
    summary = helper.apply_suggestions_to_workspace(
        root,
        target=str(args.get("target") or "despues"),
        dry_run=bool(args.get("dry_run", False)),
        include_resolved=bool(args.get("include_resolved", False)),
    )
    return json.dumps(summary, ensure_ascii=False, indent=2)


def tool_reply_thread(args: dict[str, Any]) -> str:
    root = _resolve_safe_root(args.get("root"))
    replies = args.get("replies")
    if not isinstance(replies, list):
        raise ValueError("'replies' must be a JSON array of {parentId, text}")
    author = str(args.get("author") or "Asistente IA")
    filename = Path(str(args.get("filename") or "feedback_ai_assistant.json")).name
    round_num = args.get("round")
    if round_num is not None:
        round_num = int(round_num)

    with tempfile.NamedTemporaryFile("w", suffix=".json", encoding="utf-8", delete=False) as tf:
        json.dump(replies, tf, ensure_ascii=False)
        temp_path = Path(tf.name)

    buf = io.StringIO()
    old_stdout = sys.stdout
    try:
        sys.stdout = buf
        ns = argparse.Namespace(
            root=str(root),
            replies_json=str(temp_path),
            author=author,
            round=round_num,
            filename=filename,
        )
        rc = helper.cmd_write_ai_feedback(ns)
    finally:
        sys.stdout = old_stdout
        try:
            temp_path.unlink(missing_ok=True)
        except OSError:
            pass

    if rc != 0:
        raise ValueError(buf.getvalue().strip() or "Failed to write AI feedback")
    return json.dumps({"ok": True, "message": buf.getvalue().strip()}, ensure_ascii=False, indent=2)


def tool_rotate_round(args: dict[str, Any]) -> str:
    root = _resolve_safe_root(args.get("root"))
    buf = io.StringIO()
    old_stdout = sys.stdout
    try:
        sys.stdout = buf
        ns = argparse.Namespace(
            root=str(root),
            dry_run=bool(args.get("dry_run", False)),
            archive=args.get("archive"),
        )
        rc = helper.cmd_rotate(ns)
    finally:
        sys.stdout = old_stdout

    if rc != 0:
        raise ValueError(buf.getvalue().strip() or "Failed to rotate round")
    return json.dumps({"ok": True, "message": buf.getvalue().strip()}, ensure_ascii=False, indent=2)


TOOL_DISPATCH = {
    "list_open_threads": tool_list_open_threads,
    "get_file_diff": tool_get_file_diff,
    "apply_suggestions": tool_apply_suggestions,
    "reply_thread": tool_reply_thread,
    "rotate_round": tool_rotate_round,
}


def handle_jsonrpc_message(msg: dict[str, Any]) -> dict[str, Any] | None:
    """Process one JSON-RPC 2.0 request/notification and return response or None."""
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
    """Read either a Content-Length framed message or a newline-delimited JSON line."""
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
