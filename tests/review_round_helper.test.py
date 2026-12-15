#!/usr/bin/env python3
"""Unit and integration tests for review_round_helper.py and review_round_mcp.py."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
SCRIPTS_DIR = ROOT_DIR / ".github" / "skills" / "markdown-review-round" / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import review_round_helper as helper  # noqa: E402
import review_round_mcp as mcp_srv  # noqa: E402


class ReviewRoundHelperTests(unittest.TestCase):
    def _make_sample_workspace(self, tmp: Path) -> Path:
        (tmp / "antes").mkdir(parents=True)
        (tmp / "despues").mkdir(parents=True)
        (tmp / "feedback").mkdir(parents=True)

        (tmp / "antes" / "doc.md").write_text("# Doc\nPlazo de 10 días.\n", encoding="utf-8")
        (tmp / "despues" / "doc.md").write_text(
            "# Doc\n\nPlazo de 10 días en verano y 10 días en invierno.\n\nLínea única original.\n",
            encoding="utf-8",
        )
        fb = {
            "schemaVersion": "1.2",
            "reviewer": "María López",
            "resolutions": {},
            "deletedIds": [],
            "comments": [
                {
                    "id": "cmt_ctx",
                    "parentId": None,
                    "file": "doc.md",
                    "scope": "line",
                    "side": "after",
                    "lineNumber": 3,
                    "excerpt": "Plazo de 10 días en verano y 10 días en invierno.",
                    "anchor": {
                        "lineNumber": 3,
                        "side": "after",
                        "quote": {"exact": "10 días", "prefix": "Plazo de ", "suffix": " en verano"},
                    },
                    "suggestion": {"originalText": "10 días", "proposedText": "15 días"},
                    "category": "suggestion",
                    "author": "María López",
                    "text": "Subir en verano.",
                    "createdAt": "2026-12-14T10:00:00.000Z",
                    "updatedAt": "2026-12-14T10:00:00.000Z",
                },
                {
                    "id": "cmt_unique",
                    "parentId": None,
                    "file": "doc.md",
                    "scope": "line",
                    "side": "after",
                    "lineNumber": 5,
                    "excerpt": "Línea única original.",
                    "anchor": {"lineNumber": 5, "side": "after"},
                    "suggestion": {"originalText": "Línea única original.", "proposedText": "Línea única revisada."},
                    "category": "blocker",
                    "author": "María López",
                    "text": "Actualizar texto.",
                    "createdAt": "2026-12-14T10:01:00.000Z",
                    "updatedAt": "2026-12-14T10:01:00.000Z",
                },
                {
                    "id": "cmt_missing",
                    "parentId": None,
                    "file": "doc.md",
                    "scope": "line",
                    "side": "after",
                    "lineNumber": 5,
                    "suggestion": {"originalText": "Texto que no existe", "proposedText": "Nuevo"},
                    "category": "suggestion",
                    "author": "María López",
                    "text": "No existe.",
                    "createdAt": "2026-12-14T10:02:00.000Z",
                    "updatedAt": "2026-12-14T10:02:00.000Z",
                },
                {
                    "id": "cmt_question",
                    "parentId": None,
                    "file": "doc.md",
                    "scope": "file",
                    "category": "question",
                    "author": "María López",
                    "text": "¿Aplica también a becarios?",
                    "createdAt": "2026-12-14T10:03:00.000Z",
                    "updatedAt": "2026-12-14T10:03:00.000Z",
                },
            ],
        }
        (tmp / "feedback" / "feedback_maria.json").write_text(json.dumps(fb), encoding="utf-8")
        return tmp

    def test_apply_suggestions_contextual_unique_dry_run_and_crlf(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            ws = self._make_sample_workspace(Path(td))
            # Write ambiguous file + CRLF target
            (ws / "despues" / "amb.md").write_bytes(b"rep\r\nrep\r\n")
            fb2 = {
                "schemaVersion": "1.2",
                "reviewer": "Carlos",
                "comments": [
                    {
                        "id": "cmt_amb",
                        "file": "amb.md",
                        "category": "suggestion",
                        "author": "Carlos",
                        "text": "Ambiguo",
                        "suggestion": {"originalText": "rep", "proposedText": "new"},
                        "createdAt": "2026-12-14T11:00:00.000Z",
                        "updatedAt": "2026-12-14T11:00:00.000Z",
                    }
                ],
            }
            (ws / "feedback" / "feedback_carlos.json").write_text(json.dumps(fb2), encoding="utf-8")

            # Dry run leaves file untouched
            before_bytes = (ws / "despues" / "doc.md").read_bytes()
            dry = helper.apply_suggestions_to_workspace(ws, target="despues", dry_run=True)
            self.assertEqual(dry["appliedCount"], 2)
            self.assertEqual(dry["skippedCount"], 2)
            self.assertEqual(dry["manualReviewNeededCount"], 1)
            self.assertEqual((ws / "despues" / "doc.md").read_bytes(), before_bytes)

            # Real run with CRLF preserved
            (ws / "despues" / "doc.md").write_bytes(before_bytes.replace(b"\n", b"\r\n"))
            real = helper.apply_suggestions_to_workspace(ws, target="despues", dry_run=False)
            self.assertEqual(real["appliedCount"], 2)
            updated_bytes = (ws / "despues" / "doc.md").read_bytes()
            self.assertIn(b"\r\n", updated_bytes)
            updated_text = updated_bytes.decode("utf-8")
            self.assertIn("Plazo de 15 días en verano y 10 días en invierno.", updated_text)
            self.assertIn("Línea única revisada.", updated_text)
            reasons = {s["commentId"]: s["reason"] for s in real["skipped"]}
            self.assertEqual(reasons["cmt_missing"], "not_found")
            self.assertEqual(reasons["cmt_amb"], "ambiguous")

    def test_rotate_dry_run_archive_and_write_ai_feedback_provenance(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            ws = self._make_sample_workspace(Path(td))
            rc_dry = helper.main(["rotate", "--root", str(ws), "--dry-run"])
            self.assertEqual(rc_dry, 0)
            self.assertTrue((ws / "despues_2" / "doc.md").is_file())

            rc_rot = helper.main(["rotate", "--root", str(ws), "--archive", "historial"])
            self.assertEqual(rc_rot, 0)
            hist_dirs = list((ws / "historial").glob("ronda_*"))
            self.assertEqual(len(hist_dirs), 1)
            self.assertIn("Plazo de 10 días en verano", (ws / "antes" / "doc.md").read_text(encoding="utf-8"))

            replies_file = ws / "replies.json"
            replies_file.write_text(
                json.dumps([{"parentId": "cmt_ctx", "text": "Aplicado en verano."}]),
                encoding="utf-8",
            )
            rc_ai = helper.main([
                "write-ai-feedback",
                "--root", str(ws),
                "--replies-json", str(replies_file),
                "--round", "2",
            ])
            self.assertEqual(rc_ai, 0)
            ai_json = json.loads((ws / "feedback" / "feedback_ai_assistant.json").read_text(encoding="utf-8"))
            self.assertEqual(ai_json["resolutions"], {})
            self.assertEqual(ai_json["comments"][0]["origin"], "ai")
            self.assertEqual(ai_json["comments"][0]["round"], 2)

    def test_rejects_symlink_or_traversal(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            ws = self._make_sample_workspace(Path(td))
            outside = Path(td) / "secret.md"
            outside.write_text("secret", encoding="utf-8")
            with self.assertRaises(ValueError):
                mcp_srv.tool_get_file_diff({"root": str(ws), "file_path": "../secret.md"})

            link_path = ws / "despues" / "link.md"
            try:
                os.symlink(outside, link_path)
            except (OSError, NotImplementedError):
                return
            with self.assertRaises(ValueError):
                mcp_srv.tool_get_file_diff({"root": str(ws), "file_path": "link.md"})

    def test_mcp_stdio_end_to_end(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            ws = self._make_sample_workspace(Path(td))
            reqs = [
                {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2024-11-05"}},
                {"jsonrpc": "2.0", "method": "notifications/initialized"},
                {"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
                {"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "list_open_threads", "arguments": {"root": str(ws), "format": "json"}}},
                {"jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": {"name": "get_file_diff", "arguments": {"root": str(ws), "file_path": "doc.md"}}},
                {"jsonrpc": "2.0", "id": 5, "method": "tools/call", "params": {"name": "apply_suggestions", "arguments": {"root": str(ws), "dry_run": True}}},
            ]
            stdin_data = "".join(json.dumps(r) + "\n" for r in reqs)
            proc = subprocess.run(
                [sys.executable, str(SCRIPTS_DIR / "review_round_mcp.py")],
                input=stdin_data,
                text=True,
                capture_output=True,
                encoding="utf-8",
                check=True,
            )
            responses = [json.loads(line) for line in proc.stdout.strip().splitlines() if line.strip()]
            self.assertEqual(len(responses), 5)
            self.assertEqual(responses[0]["result"]["serverInfo"]["name"], "markdown-review-round")
            tool_names = [t["name"] for t in responses[1]["result"]["tools"]]
            self.assertEqual(set(tool_names), {"list_open_threads", "get_file_diff", "apply_suggestions", "reply_thread", "rotate_round"})

            threads_payload = json.loads(responses[2]["result"]["content"][0]["text"])
            self.assertEqual(threads_payload["totalThreads"], 4)

            diff_payload = json.loads(responses[3]["result"]["content"][0]["text"])
            self.assertTrue(diff_payload["hasChanges"])
            self.assertIn("antes/doc.md", diff_payload["unifiedDiff"])

            apply_payload = json.loads(responses[4]["result"]["content"][0]["text"])
            self.assertEqual(apply_payload["appliedCount"], 2)
            self.assertTrue(apply_payload["dryRun"])


if __name__ == "__main__":
    unittest.main()
