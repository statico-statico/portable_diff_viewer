"""Unit tests for .github/skills/markdown-review-round/scripts/review_round_helper.py."""

from __future__ import annotations

import importlib.util
import io
import json
import shutil
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
HELPER_PATH = ROOT_DIR / ".github" / "skills" / "markdown-review-round" / "scripts" / "review_round_helper.py"
SAMPLE_PROJECT = ROOT_DIR / "proyectos" / "lanzamiento-producto"


def load_helper():
    spec = importlib.util.spec_from_file_location("review_round_helper", HELPER_PATH)
    module = importlib.util.module_from_spec(spec)
    assert spec and spec.loader
    spec.loader.exec_module(module)
    return module


class TestReviewRoundHelper(unittest.TestCase):
    def setUp(self) -> None:
        self.helper = load_helper()
        self.tmp_dir = Path(tempfile.mkdtemp(prefix="pda_unittest_"))
        self.project_dir = self.tmp_dir / "lanzamiento-producto"
        shutil.copytree(SAMPLE_PROJECT, self.project_dir)

    def tearDown(self) -> None:
        shutil.rmtree(self.tmp_dir, ignore_errors=True)

    def _run_cli(self, argv: list[str]) -> tuple[int, str]:
        buf = io.StringIO()
        with redirect_stdout(buf):
            code = self.helper.main(argv)
        return code, buf.getvalue()

    def test_list_iterations_json_and_md(self) -> None:
        code, out = self._run_cli(["list-iterations", "--project", str(self.project_dir), "--format", "json"])
        self.assertEqual(code, 0)
        data = json.loads(out)
        self.assertEqual([it["id"] for it in data["iterations"]], ["iteracion_1", "iteracion_2"])
        self.assertTrue(data["iterations"][-1]["isLatest"])
        self.assertEqual(data["iterations"][0]["status"], "approved")
        self.assertEqual(data["iterations"][1]["openThreads"], 2)

        code_md, out_md = self._run_cli(["list-iterations", "--project", str(self.project_dir), "--format", "md"])
        self.assertEqual(code_md, 0)
        self.assertIn("iteracion_2", out_md)
        self.assertIn("★", out_md)

    def test_new_iteration_copies_docs_excludes_feedback_and_updates_prev_status(self) -> None:
        code, out = self._run_cli([
            "new-iteration",
            "--project", str(self.project_dir),
            "--status", "in_review",
            "--prev-status", "changes_requested",
            "--title", "Iteración 3 · Ajuste Final",
            "--by", "UnitTest",
        ])
        self.assertEqual(code, 0)
        self.assertIn("iteracion_3/", out)

        iter3 = self.project_dir / "iteracion_3"
        self.assertTrue((iter3 / "plan-lanzamiento.md").is_file())
        self.assertTrue((iter3 / "feedback").is_dir())
        self.assertEqual(list((iter3 / "feedback").glob("*.json")), [])

        meta3 = json.loads((iter3 / "iteration.json").read_text(encoding="utf-8"))
        self.assertEqual(meta3["status"], "in_review")
        self.assertEqual(meta3["title"], "Iteración 3 · Ajuste Final")
        self.assertEqual(meta3["updatedBy"], "UnitTest")

        meta2 = json.loads((self.project_dir / "iteracion_2" / "iteration.json").read_text(encoding="utf-8"))
        self.assertEqual(meta2["status"], "changes_requested")

        # Creating another iteration from iteracion_2 increments cleanly to iteracion_4
        code_next, out_next = self._run_cli(["new-iteration", "--project", str(self.project_dir), "--from", "iteracion_2"])
        self.assertEqual(code_next, 0)
        self.assertIn("iteracion_4/", out_next)

        # Invalid --from iteration must fail gracefully
        code_bad, _ = self._run_cli(["new-iteration", "--project", str(self.project_dir), "--from", "iteracion_99"])
        self.assertEqual(code_bad, 1)

    def test_export_include_base_open_and_write_ai_feedback(self) -> None:
        self._run_cli(["new-iteration", "--project", str(self.project_dir), "--status", "in_review"])

        # Export on empty iteracion_3 with --include-base-open inherits iteracion_2 threads
        code, out = self._run_cli([
            "export",
            "--project", str(self.project_dir),
            "--iteration", "iteracion_3",
            "--include-base-open",
            "--format", "json",
        ])
        self.assertEqual(code, 0)
        pack = json.loads(out)
        self.assertEqual(pack["totalThreads"], 2)
        self.assertTrue(all(th["inheritedFrom"] == "iteracion_2" for th in pack["files"][0]["threads"]))

        # Write AI reply linking to parentId from iteracion_2
        replies_file = self.tmp_dir / "replies.json"
        replies_file.write_text(
            json.dumps([{"parentId": "cmt_prod_ana_2", "text": "Aplicado en iteracion_3."}]),
            encoding="utf-8",
        )
        code_ai, _ = self._run_cli([
            "write-ai-feedback",
            "--project", str(self.project_dir),
            "--iteration", "iteracion_3",
            "--replies-json", str(replies_file),
        ])
        self.assertEqual(code_ai, 0)

        ai_json_path = self.project_dir / "iteracion_3" / "feedback" / "feedback_ai_assistant.json"
        ai_data = json.loads(ai_json_path.read_text(encoding="utf-8"))
        self.assertEqual(ai_data["resolutions"], {})
        self.assertEqual(len(ai_data["comments"]), 1)
        self.assertEqual(ai_data["comments"][0]["parentId"], "cmt_prod_ana_2")

    def test_set_status_and_path_traversal_guard(self) -> None:
        code, _ = self._run_cli([
            "set-status",
            "--project", str(self.project_dir),
            "--iteration", "iteracion_2",
            "--status", "approved",
            "--title", "Aprobada Comercial",
            "--by", "Dirección",
        ])
        self.assertEqual(code, 0)
        meta2 = json.loads((self.project_dir / "iteracion_2" / "iteration.json").read_text(encoding="utf-8"))
        self.assertEqual(meta2["status"], "approved")
        self.assertEqual(meta2["title"], "Aprobada Comercial")

        # Path traversal attempt in write-ai-feedback --filename
        replies_file = self.tmp_dir / "r.json"
        replies_file.write_text("[]", encoding="utf-8")
        code_bad, _ = self._run_cli([
            "write-ai-feedback",
            "--project", str(self.project_dir),
            "--iteration", "iteracion_2",
            "--replies-json", str(replies_file),
            "--filename", "../escape.json",
        ])
        self.assertEqual(code_bad, 1)
        self.assertFalse((self.project_dir / "iteracion_2" / "escape.json").exists())

    def test_is_within_dir_blocks_outside_path(self) -> None:
        base = self.project_dir / "iteracion_2" / "feedback"
        inside = base / "feedback_ok.json"
        outside = self.project_dir / "outside.json"
        self.assertTrue(self.helper._is_within_dir(base, inside))
        self.assertFalse(self.helper._is_within_dir(base, outside))


if __name__ == "__main__":
    unittest.main()
