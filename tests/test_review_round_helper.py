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

    def test_apply_suggestions_dry_run_apply_and_edge_cases(self) -> None:
        iter2 = self.project_dir / "iteracion_2"
        doc_path = iter2 / "doc-sug.md"
        doc_path.write_text("# Guía\n\nRevisión semanal de enlaces.\nRepetido Repetido\n", encoding="utf-8")

        fb_file = iter2 / "feedback" / "feedback_sug_test.json"
        fb_payload = {
            "schemaVersion": "1.2",
            "reviewer": "Elena Torres",
            "comments": [
                {
                    "id": "cmt_sug_ok",
                    "file": "doc-sug.md",
                    "scope": "line",
                    "side": "after",
                    "lineNumber": 3,
                    "category": "suggestion",
                    "author": "Elena Torres",
                    "text": "Cambiar cadencia",
                    "suggestion": {
                        "originalText": "semanal de enlaces",
                        "proposedText": "diaria automática de enlaces",
                    },
                },
                {
                    "id": "cmt_sug_overlap",
                    "file": "doc-sug.md",
                    "scope": "line",
                    "side": "after",
                    "lineNumber": 3,
                    "category": "suggestion",
                    "author": "Elena Torres",
                    "text": "Solapado",
                    "suggestion": {
                        "originalText": "semanal",
                        "proposedText": "mensual",
                    },
                },
                {
                    "id": "cmt_sug_ambig",
                    "file": "doc-sug.md",
                    "scope": "line",
                    "side": "after",
                    "lineNumber": 4,
                    "category": "suggestion",
                    "author": "Elena Torres",
                    "text": "Ambiguo",
                    "suggestion": {
                        "originalText": "Repetido",
                        "proposedText": "Único",
                    },
                },
                {
                    "id": "cmt_sug_unsafe",
                    "file": "../escape.md",
                    "scope": "file",
                    "category": "suggestion",
                    "author": "Elena Torres",
                    "text": "Path traversal",
                    "suggestion": {"originalText": "a", "proposedText": "b"},
                },
            ],
            "resolutions": {},
        }
        fb_file.write_text(json.dumps(fb_payload, ensure_ascii=False), encoding="utf-8")

        # Dry run must not modify doc
        code_dry, out_dry = self._run_cli([
            "apply-suggestions",
            "--project", str(self.project_dir),
            "--iteration", "iteracion_2",
            "--dry-run",
            "--format", "json",
        ])
        self.assertEqual(code_dry, 0)
        res_dry = json.loads(out_dry)
        self.assertEqual(res_dry["dryRun"], True)
        applied_ids = {a["commentId"] for a in res_dry["applied"]}
        self.assertIn("cmt_sug_ok", applied_ids)
        self.assertEqual(res_dry["appliedCount"], 2)
        reasons = {s["commentId"]: s["reason"] for s in res_dry["skipped"]}
        self.assertEqual(reasons["cmt_sug_overlap"], "overlap")
        self.assertEqual(reasons["cmt_sug_ambig"], "ambiguous")
        self.assertEqual(reasons["cmt_sug_unsafe"], "unsafe_path")
        self.assertIn("semanal de enlaces", doc_path.read_text(encoding="utf-8"))

        # Real apply modifies doc
        code_app, out_app = self._run_cli([
            "apply-suggestions",
            "--project", str(self.project_dir),
            "--iteration", "iteracion_2",
            "--format", "json",
        ])
        self.assertEqual(code_app, 0)
        self.assertEqual(json.loads(out_app)["appliedCount"], 2)
        self.assertIn("diaria automática de enlaces", doc_path.read_text(encoding="utf-8"))

        # --include-base-open into a brand-new iteracion_3
        self._run_cli(["new-iteration", "--project", str(self.project_dir), "--status", "in_review"])
        (self.project_dir / "iteracion_3" / "doc-sug.md").write_text(
            "# Guía\n\nRevisión semanal de enlaces.\n",
            encoding="utf-8",
        )
        code_base, out_base = self._run_cli([
            "apply-suggestions",
            "--project", str(self.project_dir),
            "--iteration", "iteracion_3",
            "--include-base-open",
            "--format", "json",
        ])
        self.assertEqual(code_base, 0)
        self.assertGreaterEqual(json.loads(out_base)["appliedCount"], 1)
        self.assertIn("diaria automática de enlaces", (self.project_dir / "iteracion_3" / "doc-sug.md").read_text(encoding="utf-8"))

    def test_write_ai_feedback_sets_origin_and_round(self) -> None:
        replies_file = self.tmp_dir / "replies_round.json"
        replies_file.write_text(
            json.dumps([{"parentId": "cmt_prod_ana_2", "text": "Respuesta IA con ronda explícita."}]),
            encoding="utf-8",
        )
        code, _ = self._run_cli([
            "write-ai-feedback",
            "--project", str(self.project_dir),
            "--iteration", "iteracion_2",
            "--round", "5",
            "--replies-json", str(replies_file),
        ])
        self.assertEqual(code, 0)
        ai_data = json.loads((self.project_dir / "iteracion_2" / "feedback" / "feedback_ai_assistant.json").read_text(encoding="utf-8"))
        self.assertEqual(ai_data["comments"][0]["origin"], "ai")
        self.assertEqual(ai_data["comments"][0]["round"], 5)

    def test_mcp_server_jsonrpc_tools(self) -> None:
        mcp_path = ROOT_DIR / ".github" / "skills" / "markdown-review-round" / "scripts" / "review_round_mcp.py"
        spec = importlib.util.spec_from_file_location("review_round_mcp", mcp_path)
        mcp = importlib.util.module_from_spec(spec)
        assert spec and spec.loader
        spec.loader.exec_module(mcp)

        init_resp = mcp.handle_jsonrpc_message({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}})
        self.assertEqual(init_resp["result"]["serverInfo"]["name"], "markdown-review-round")

        list_resp = mcp.handle_jsonrpc_message({"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}})
        names = {t["name"] for t in list_resp["result"]["tools"]}
        self.assertEqual(names, {
            "list_iterations",
            "list_open_threads",
            "get_file_diff",
            "apply_suggestions",
            "reply_thread",
            "new_iteration",
            "set_iteration_status",
            "reanchor_feedback",
            "release_iteration",
        })

        def call(cid: int, name: str, arguments: dict) -> dict:
            resp = mcp.handle_jsonrpc_message({
                "jsonrpc": "2.0",
                "id": cid,
                "method": "tools/call",
                "params": {"name": name, "arguments": arguments},
            })
            self.assertFalse(resp["result"]["isError"], resp["result"]["content"][0]["text"])
            return resp["result"]["content"][0]["text"]

        proj = str(self.project_dir)
        iters = json.loads(call(3, "list_iterations", {"project": proj}))
        self.assertEqual(len(iters["iterations"]), 2)

        threads = json.loads(call(4, "list_open_threads", {"project": proj, "iteration": "iteracion_2"}))
        self.assertEqual(threads["totalThreads"], 2)

        diff_txt = call(5, "get_file_diff", {"project": proj, "file_path": "plan-lanzamiento.md"})
        self.assertIn("iteracion_1/plan-lanzamiento.md", diff_txt)

        new_res = json.loads(call(6, "new_iteration", {"project": proj, "status": "in_review", "title": "MCP Iter 3"}))
        self.assertTrue(new_res["ok"])

        st_res = json.loads(call(7, "set_iteration_status", {"project": proj, "iteration": "iteracion_3", "status": "approved"}))
        self.assertTrue(st_res["ok"])

        app_res = json.loads(call(8, "apply_suggestions", {"project": proj, "iteration": "iteracion_3", "dry_run": True}))
        self.assertTrue(app_res["dryRun"])

        rep_res = json.loads(call(9, "reply_thread", {
            "project": proj,
            "iteration": "iteracion_3",
            "replies": [{"parentId": "cmt_prod_ana_2", "text": "Respondido vía MCP."}],
            "round": 3,
        }))
        self.assertTrue(rep_res["ok"])
        ai_json = json.loads((self.project_dir / "iteracion_3" / "feedback" / "feedback_ai_assistant.json").read_text(encoding="utf-8"))
        self.assertEqual(ai_json["comments"][0]["origin"], "ai")
        self.assertEqual(ai_json["comments"][0]["round"], 3)

        rean_res = json.loads(call(10, "reanchor_feedback", {
            "project": proj,
            "from_iteration": "iteracion_2",
            "to_iteration": "iteracion_3",
            "dry_run": True,
        }))
        self.assertEqual(rean_res["carriedRoots"], 2)

        rel_res = json.loads(call(11, "release_iteration", {
            "project": proj,
            "from_iteration": "iteracion_2",
            "to_iteration": "iteracion_3",
            "status": "in_review",
            "prev_status": "archived",
            "title": "MCP Release 3",
            "replies": [{"parentId": "cmt_prod_ana_2", "text": "Release MCP"}],
        }))
        self.assertEqual(rel_res["status"], "in_review")
        self.assertEqual(rel_res["aiRepliesProcessed"], 1)
        self.assertTrue((self.project_dir / "iteracion_3" / "feedback" / "feedback_carryover.json").is_file())

    def test_reanchor_feedback_rename_chain_and_idempotency(self) -> None:
        corp_copy = self.tmp_dir / "documentacion-corporativa"
        shutil.copytree(ROOT_DIR / "proyectos" / "documentacion-corporativa", corp_copy)

        # Dry run on iteracion_2 -> iteracion_3
        code_dry, out_dry = self._run_cli([
            "reanchor-feedback",
            "--project", str(corp_copy),
            "--from", "iteracion_2",
            "--to", "iteracion_3",
            "--dry-run",
            "--format", "json",
        ])
        self.assertEqual(code_dry, 0)
        dry_data = json.loads(out_dry)
        self.assertTrue(dry_data["dryRun"])
        self.assertFalse((corp_copy / "iteracion_3" / "feedback" / "feedback_carryover.json").exists())
        self.assertGreaterEqual(dry_data["carriedRoots"], 5)

        # Real write + idempotency check
        code_1, out_1 = self._run_cli([
            "reanchor-feedback",
            "--project", str(corp_copy),
            "--from", "iteracion_2",
            "--to", "iteracion_3",
            "--format", "json",
        ])
        self.assertEqual(code_1, 0)
        d1 = json.loads(out_1)
        carry_path = corp_copy / "iteracion_3" / "feedback" / "feedback_carryover.json"
        self.assertTrue(carry_path.is_file())
        carry_json = json.loads(carry_path.read_text(encoding="utf-8"))
        self.assertEqual(carry_json["resolutions"], {})

        # Verify Elena's rename-file comment (cmt_sample_elena_4) was relocated to politicas/normativa-trabajo-remoto.md
        by_id = {c["id"]: c for c in carry_json["comments"]}
        self.assertIn("cmt_sample_elena_4", by_id)
        self.assertEqual(by_id["cmt_sample_elena_4"]["file"], "politicas/normativa-trabajo-remoto.md")
        self.assertEqual(by_id["cmt_sample_elena_4"]["carryOver"]["renamedFrom"], "protocolo-teletrabajo.md")
        self.assertEqual(by_id["cmt_sample_elena_4"]["inheritedFrom"], "iteracion_2")

        # Verify second run is idempotent
        code_2, out_2 = self._run_cli([
            "reanchor-feedback",
            "--project", str(corp_copy),
            "--from", "iteracion_2",
            "--to", "iteracion_3",
            "--format", "json",
        ])
        self.assertEqual(code_2, 0)
        d2 = json.loads(out_2)
        self.assertEqual(d2["carriedRoots"], d1["carriedRoots"])

        # Verify chain carry-over into new iteracion_4 preserves comments originating in iteracion_2
        self._run_cli(["new-iteration", "--project", str(corp_copy), "--from", "iteracion_3"])
        code_4, out_4 = self._run_cli([
            "reanchor-feedback",
            "--project", str(corp_copy),
            "--from", "iteracion_3",
            "--to", "iteracion_4",
            "--format", "json",
        ])
        self.assertEqual(code_4, 0)
        carry4 = json.loads((corp_copy / "iteracion_4" / "feedback" / "feedback_carryover.json").read_text(encoding="utf-8"))
        c4_by_id = {c["id"]: c for c in carry4["comments"]}
        self.assertIn("cmt_sample_elena_4", c4_by_id)
        self.assertEqual(c4_by_id["cmt_sample_elena_4"]["carryOver"]["firstIteration"], "iteracion_2")
        self.assertEqual(c4_by_id["cmt_sample_elena_4"]["inheritedFrom"], "iteracion_3")

        # Path traversal guard on --filename
        code_bad, _ = self._run_cli([
            "reanchor-feedback",
            "--project", str(corp_copy),
            "--from", "iteracion_2",
            "--to", "iteracion_3",
            "--filename", "../bad.json",
        ])
        self.assertEqual(code_bad, 1)
        self.assertFalse((corp_copy / "iteracion_3" / "bad.json").exists())

    def test_release_iteration_cli_orchestrator(self) -> None:
        self._run_cli(["new-iteration", "--project", str(self.project_dir), "--status", "draft"])
        replies_file = self.tmp_dir / "rel_replies.json"
        replies_file.write_text(
            json.dumps([{"parentId": "cmt_prod_ana_2", "text": "Publicado en release 3."}]),
            encoding="utf-8",
        )

        # Dry run leaves disk untouched
        code_dry, out_dry = self._run_cli([
            "release-iteration",
            "--project", str(self.project_dir),
            "--from", "iteracion_2",
            "--to", "iteracion_3",
            "--replies-json", str(replies_file),
            "--status", "in_review",
            "--prev-status", "archived",
            "--dry-run",
            "--format", "json",
        ])
        self.assertEqual(code_dry, 0)
        self.assertTrue(json.loads(out_dry)["dryRun"])
        self.assertFalse((self.project_dir / "iteracion_3" / "feedback" / "feedback_carryover.json").exists())

        # Real release
        code_rel, out_rel = self._run_cli([
            "release-iteration",
            "--project", str(self.project_dir),
            "--from", "iteracion_2",
            "--to", "iteracion_3",
            "--replies-json", str(replies_file),
            "--status", "in_review",
            "--prev-status", "archived",
            "--title", "Release 3",
            "--format", "json",
        ])
        self.assertEqual(code_rel, 0)
        res = json.loads(out_rel)
        self.assertEqual(res["aiRepliesProcessed"], 1)
        self.assertEqual(res["reanchor"]["carriedRoots"], 2)

        meta2 = json.loads((self.project_dir / "iteracion_2" / "iteration.json").read_text(encoding="utf-8"))
        meta3 = json.loads((self.project_dir / "iteracion_3" / "iteration.json").read_text(encoding="utf-8"))
        self.assertEqual(meta2["status"], "archived")
        self.assertEqual(meta3["status"], "in_review")
        self.assertEqual(meta3["title"], "Release 3")

        ai_json = json.loads((self.project_dir / "iteracion_3" / "feedback" / "feedback_ai_assistant.json").read_text(encoding="utf-8"))
        self.assertEqual(ai_json["resolutions"], {})
        self.assertEqual(ai_json["comments"][0]["origin"], "ai")
        self.assertEqual(ai_json["comments"][0]["round"], 3)


if __name__ == "__main__":
    unittest.main()
