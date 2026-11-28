# -*- coding: utf-8 -*-
"""i18n 骨架回归：三命名空间、回退、占位符、check_i18n、Electron 接线。"""
import ast
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))

from app import i18n  # noqa: E402
import check_i18n  # noqa: E402

META = {"source": "zh-CN", "fallback": "zh-CN", "enabled": ["zh-CN", "en"]}

ZH_APP = {
    "status": {"connecting": "正在连接 {host}…", "row_count": "共 {count} 行"},
    "sidecar": {"status": {"ready": "Python 服务已就绪"}},
}
EN_APP = {
    "status": {"connecting": "Connecting to {host}…", "row_count": "{count} rows"},
    "sidecar": {"status": {"ready": "Python service is ready"}},
}
ZH_INJECT = {
    "row": {"confirm": "确认", "reject": "拒绝"},
    "toast": {"saved": "已保存 {count} 行"},
}
EN_INJECT = {
    "row": {"confirm": "Confirm", "reject": "Reject"},
    "toast": {"saved": "Saved {count} rows"},
}
ZH_ELECTRON = {
    "workspace": {"welcome": {"title": "欢迎使用 Serapi", "hint": "连接后开始"}},
    "connection": {"connected": "已连接 {host}"},
}
EN_ELECTRON = {
    "workspace": {"welcome": {"title": "Welcome to Serapi", "hint": "Connect to start"}},
    "connection": {"connected": "Connected to {host}"},
}

# 加载器回退测试用：en 故意缺 key，走 zh-CN 原文。
EN_APP_FALLBACK = {"status": {"connecting": "Connecting to {host}…"}}
EN_INJECT_FALLBACK = {
    "row": {"confirm": "Confirm"},
    "toast": {"saved": "Saved {count} rows"},
}
EN_ELECTRON_FALLBACK = {"workspace": {"welcome": {"title": "Welcome to Serapi"}}}


def write_catalog(root, rel, data):
    path = Path(root) / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n",
                    encoding="utf-8")
    return path


def build(root, zh_app=None, en_app=None, zh_inject=None, en_inject=None,
          zh_electron=None, en_electron=None, meta=None):
    root = Path(root)
    write_catalog(root, "locales.json", meta or META)
    write_catalog(root, "zh-CN/app.json", ZH_APP if zh_app is None else zh_app)
    write_catalog(root, "en/app.json", EN_APP if en_app is None else en_app)
    write_catalog(root, "zh-CN/inject.json",
                  ZH_INJECT if zh_inject is None else zh_inject)
    write_catalog(root, "en/inject.json",
                  EN_INJECT if en_inject is None else en_inject)
    write_catalog(root, "zh-CN/electron.json",
                  ZH_ELECTRON if zh_electron is None else zh_electron)
    write_catalog(root, "en/electron.json",
                  EN_ELECTRON if en_electron is None else en_electron)
    return root


class LoaderTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="serapi-i18n-"))
        build(self.tmp, en_app=EN_APP_FALLBACK,
              en_inject=EN_INJECT_FALLBACK,
              en_electron=EN_ELECTRON_FALLBACK)
        i18n.configure("en", root=self.tmp)

    def tearDown(self):
        i18n.configure("zh-CN")
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_app_falls_back_to_source(self):
        self.assertEqual(i18n.tr("status.row_count", count=3), "共 3 行")

    def test_inject_namespace_is_loaded(self):
        self.assertEqual(i18n.tr("row.confirm"), "Confirm")
        self.assertEqual(i18n.tr("row.reject"), "拒绝")

    def test_electron_namespace_is_loaded(self):
        self.assertEqual(i18n.tr("workspace.welcome.title"), "Welcome to Serapi")
        self.assertEqual(i18n.tr("workspace.welcome.hint"), "连接后开始")

    def test_placeholder_substitution(self):
        self.assertEqual(i18n.tr("status.connecting", host="demo"),
                         "Connecting to demo…")

    def test_missing_key_returns_empty_without_leaking_key(self):
        with self.assertLogs("app.i18n", level="WARNING") as logs:
            value = i18n.tr("ghost.missing")
        self.assertEqual(value, "")
        self.assertNotIn("ghost.missing", value)
        self.assertTrue(any("ghost.missing" in line for line in logs.output))

    def test_unknown_locale_falls_back(self):
        with self.assertLogs("app.i18n", level="WARNING"):
            active = i18n.configure("ja", root=self.tmp)
        self.assertEqual(active, "zh-CN")
        self.assertEqual(i18n.tr("row.confirm"), "确认")

    def test_placeholder_edge_cases_match_js_contract(self):
        cases = [
            ("Connected to {host}", {"host": "h1"}, "Connected to h1"),
            ("Connected to {host}", {}, "Connected to "),
            ("Connected to {hsot}", {"host": "h1"}, "Connected to "),
            ("A {x} B", {}, "A  B"),
            ("{n}+{n}={n}", {"n": "2"}, "2+2=2"),
            ("a {not a name} b", {}, "a {not a name} b"),
            ("row {0}", {}, "row {0}"),
        ]
        for template, params, expected in cases:
            self.assertEqual(
                i18n._format(template, "edge.case", params), expected,
                f"{template!r} with {params!r}",
            )

        # A typo is dropped AND named in the log; prose braces are not parameters.
        with self.assertLogs("app.i18n", level="WARNING") as logs:
            i18n._format("Connected to {hsot}", "edge.typo", {"host": "h1"})
        joined = "\n".join(logs.output)
        self.assertIn("hsot", joined)
        self.assertIn("edge.typo", joined)

    def test_missing_parameter_drops_placeholder(self):
        with self.assertLogs("app.i18n", level="WARNING") as logs:
            value = i18n.tr("status.connecting", other="x")
        self.assertEqual(value, "Connecting to …")
        self.assertNotIn("{", value, "a missing parameter must not show {host} to the user")
        self.assertNotIn("status.connecting", value)
        joined = "\n".join(logs.output)
        self.assertIn("host", joined, "the dropped parameter must be named in the log")
        self.assertIn("status.connecting", joined, "the log must name the key, so typos stay diagnosable")

    def test_js_bootstrap_contains_inject_catalog(self):
        bootstrap = i18n.js_bootstrap("inject")
        prefix = "window.__SERAPI_I18N = "
        self.assertTrue(bootstrap.startswith(prefix))
        payload = json.loads(bootstrap[len(prefix):].rstrip(";"))
        self.assertEqual(payload["locale"], "en")
        self.assertEqual(payload["messages"]["en"]["row.confirm"], "Confirm")
        self.assertEqual(payload["messages"]["zh-CN"]["row.reject"], "拒绝")

    def test_js_bootstrap_contains_electron_catalog(self):
        payload = json.loads(
            i18n.js_bootstrap("electron").split("= ", 1)[1].rstrip(";"))
        self.assertEqual(payload["namespace"], "electron")
        self.assertEqual(payload["messages"]["en"]["workspace.welcome.title"],
                         "Welcome to Serapi")

    @unittest.skipUnless(shutil.which("node"), "node 不可用")
    def test_electron_node_loader(self):
        script = """
const assert = require('node:assert');
const { buildPayload, translate } = require(process.env.SERAPI_ELECTRON_I18N);
const payload = buildPayload('electron', 'en', process.env.SERAPI_I18N_DIR);
assert.equal(payload.locale, 'en');
assert.equal(translate(payload, 'workspace.welcome.title'), 'Welcome to Serapi');
assert.equal(translate(payload, 'workspace.welcome.hint'), '连接后开始');
assert.equal(translate(payload, 'ghost.key'), '');
console.log('ELECTRON_I18N: PASS');
"""
        env = dict(os.environ,
                   SERAPI_ELECTRON_I18N=str(ROOT / "electron" / "i18n.js"),
                   SERAPI_I18N_DIR=str(self.tmp))
        proc = subprocess.run([shutil.which("node"), "-e", script],
                              capture_output=True, text=True, encoding="utf-8",
                              env=env)
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertIn("ELECTRON_I18N: PASS", proc.stdout)

    @unittest.skipUnless(shutil.which("node"), "node 不可用")
    def test_inject_js_falls_back_and_formats(self):
        js_source = (ROOT / "app" / "i18n.js").read_text(encoding="utf-8")
        script = (
            "var window = {};\n"
            + i18n.js_bootstrap("inject") + "\n"
            + js_source + "\n"
            + "var out = ["
            + "window.serapiT('row.confirm'),"
            + "window.serapiT('row.reject'),"
            + "window.serapiT('toast.saved', {count: 2}),"
            + "window.serapiT('ghost.key')"
            + "];\n"
            + "console.log(JSON.stringify(out));\n"
        )
        path = self.tmp / "run_i18n.js"
        path.write_text(script, encoding="utf-8")
        proc = subprocess.run([shutil.which("node"), str(path)],
                              capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(proc.returncode, 0, proc.stderr)
        values = json.loads(proc.stdout.strip().splitlines()[-1])
        self.assertEqual(values, ["Confirm", "拒绝", "Saved 2 rows", ""])


class CatalogCheckTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="serapi-i18n-check-"))

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_repo_catalogs_are_clean(self):
        report = check_i18n.check(ROOT / "i18n")
        self.assertEqual(report.errors, [])
        self.assertEqual(report.warnings, [])

    def test_consistent_catalog_passes(self):
        build(self.tmp)
        report = check_i18n.check(self.tmp)
        self.assertEqual(report.errors, [])
        self.assertEqual(report.warnings, [])

    def test_missing_app_key_fails(self):
        build(self.tmp, en_app=EN_APP_FALLBACK)
        report = check_i18n.check(self.tmp)
        self.assertTrue(any("missing key in en" in e for e in report.errors),
                        report.errors)

    def test_missing_electron_key_fails(self):
        build(self.tmp, en_electron=EN_ELECTRON_FALLBACK)
        report = check_i18n.check(self.tmp)
        self.assertTrue(any("electron" in e and "missing key in en" in e
                            for e in report.errors), report.errors)

    def test_unbalanced_braces_fail(self):
        build(self.tmp, en_app={"status": {
            "connecting": "Connecting to {host…",
            "row_count": "{count} rows",
        }, "sidecar": EN_APP["sidecar"]})
        report = check_i18n.check(self.tmp)
        self.assertTrue(any("unbalanced braces" in e for e in report.errors), report.errors)

    def test_unsupported_field_fails(self):
        build(self.tmp, en_app={"status": {
            "connecting": "Connecting to {host!r}…",
            "row_count": "{count} rows",
        }, "sidecar": EN_APP["sidecar"]})
        report = check_i18n.check(self.tmp)
        self.assertTrue(any("unsupported field" in e for e in report.errors), report.errors)

    def test_prose_braces_are_allowed(self):
        build(self.tmp, en_app={"status": {
            "connecting": "Connecting to {host}…",
            "row_count": "rows {0}",
        }, "sidecar": EN_APP["sidecar"]}, zh_app={"status": {
            "connecting": "正在连接 {host}…",
            "row_count": "行 {0}",
        }, "sidecar": ZH_APP["sidecar"]})
        report = check_i18n.check(self.tmp)
        self.assertEqual(report.errors, [], report.errors)

    def test_placeholder_parity_with_runtime(self):
        self.assertEqual(i18n.placeholders("{host!r}"), set())
        self.assertEqual(i18n.placeholders("row {0}"), set())
        self.assertEqual(i18n.placeholders("a {not a name} b"), set())
        self.assertEqual(i18n.placeholders("Connected to {host}"), {"host"})
        self.assertEqual(i18n._format("row {0}", "probe", {}), "row {0}")
        self.assertEqual(i18n._format("{host!r}", "probe", {}), "{host!r}")

    def test_placeholder_mismatch_fails(self):
        build(self.tmp, en_app={"status": {
            "connecting": "Connecting to {server}…",
            "row_count": "{count} rows",
        }, "sidecar": EN_APP["sidecar"]})
        report = check_i18n.check(self.tmp)
        self.assertTrue(any("placeholders" in e for e in report.errors),
                        report.errors)

    def test_type_conflict_fails(self):
        build(self.tmp, zh_app={"status": {"connecting": "正在连接 {host}…"},
                                "theme": {"title": "风格"}},
              en_app={"status": {"connecting": "Connecting to {host}…"},
                      "theme": "Appearance"})
        report = check_i18n.check(self.tmp)
        self.assertTrue(any("is an object in" in e for e in report.errors),
                        report.errors)

    def test_empty_value_fails(self):
        build(self.tmp, en_app={"status": {
            "connecting": "Connecting to {host}…",
            "row_count": "   ",
        }, "sidecar": EN_APP["sidecar"]})
        report = check_i18n.check(self.tmp)
        self.assertTrue(any("is empty" in e for e in report.errors),
                        report.errors)

    def test_non_string_value_fails(self):
        build(self.tmp, en_app={"status": {
            "connecting": "Connecting to {host}…",
            "row_count": 3,
        }, "sidecar": EN_APP["sidecar"]})
        report = check_i18n.check(self.tmp)
        self.assertTrue(any("must be a string" in e for e in report.errors),
                        report.errors)

    def test_identical_translation_is_warning_only(self):
        build(self.tmp, en_app={"status": {
            "connecting": "正在连接 {host}…",
            "row_count": "共 {count} 行",
        }, "sidecar": ZH_APP["sidecar"]})
        report = check_i18n.check(self.tmp)
        self.assertEqual(report.errors, [])
        self.assertTrue(any("identical to zh-CN" in w for w in report.warnings),
                        report.warnings)

    def test_cli_exit_codes(self):
        good = build(self.tmp / "good")
        bad = build(self.tmp / "bad", en_inject={"row": {"confirm": "Confirm"}})
        script = str(ROOT / "scripts" / "check_i18n.py")
        ok = subprocess.run([sys.executable, script, "--root", str(good)],
                            capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(ok.returncode, 0, ok.stdout + ok.stderr)
        self.assertIn("I18N CHECK: PASS", ok.stdout)
        fail = subprocess.run([sys.executable, script, "--root", str(bad)],
                             capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(fail.returncode, 1, fail.stdout + fail.stderr)
        self.assertIn("I18N CHECK: FAIL", fail.stdout)


class SkeletonGuardTest(unittest.TestCase):
    def test_locales_manifest(self):
        meta = json.loads((ROOT / "i18n" / "locales.json").read_text(encoding="utf-8"))
        self.assertEqual(meta["source"], "zh-CN")
        self.assertEqual(meta["fallback"], "zh-CN")
        self.assertEqual(meta["enabled"], ["zh-CN", "en"])

    def test_loader_has_no_qt_dependency(self):
        source = (ROOT / "app" / "i18n.py").read_text(encoding="utf-8")
        tree = ast.parse(source)
        forbidden = {"PyQt5", "PyQt6", "PySide2", "PySide6"}
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    self.assertNotIn(alias.name.split(".")[0], forbidden)
            elif isinstance(node, ast.ImportFrom):
                self.assertNotIn((node.module or "").split(".")[0], forbidden)

    def test_python_namespaces_cover_electron(self):
        source = (ROOT / "app" / "i18n.py").read_text(encoding="utf-8")
        self.assertIn('"app", "inject", "electron"', source)

    def test_inject_runtime_is_es5(self):
        source = (ROOT / "app" / "i18n.js").read_text(encoding="utf-8")
        self.assertIn("window.serapiT", source)
        self.assertNotIn("=>", source)
        self.assertIsNone(re.search(r"\b(let|const)\s", source))
        self.assertNotIn(chr(96), source)

    def test_no_second_copy_of_messages(self):
        inject = (ROOT / "app" / "i18n.js").read_text(encoding="utf-8")
        loader = (ROOT / "electron" / "i18n.js").read_text(encoding="utf-8")
        self.assertNotIn("正在连接", inject)
        self.assertNotIn("Confirm all", inject)
        self.assertNotIn("欢迎使用 Serapi", loader)

    def test_packaging_manifest_includes_i18n(self):
        spec = (ROOT / "Serapi.spec").read_text(encoding="utf-8")
        self.assertIn('("app/i18n.js", "app")', spec)
        self.assertIn('("i18n", "i18n")', spec)

        pkg = json.loads((ROOT / "electron" / "package.json").read_text(
            encoding="utf-8"))
        files = pkg["build"]["files"]
        self.assertIn("i18n.js", files)
        self.assertTrue(any(isinstance(item, dict) and item.get("to") == "i18n"
                            and "i18n" in item.get("from", "") for item in files),
                        files)

        manifest = json.loads((ROOT / "electron" / "bridge-scripts.json").read_text(
            encoding="utf-8"))
        self.assertIn("i18n.js", manifest["scripts"])

    def test_electron_bridge_is_wired(self):
        main = (ROOT / "electron" / "main.js").read_text(encoding="utf-8")
        preload = (ROOT / "electron" / "preload.js").read_text(encoding="utf-8")
        inject = (ROOT / "electron" / "bridge-inject.js").read_text(encoding="utf-8")
        self.assertIn("i18n:catalog", main)
        self.assertIn("getI18nPayload('inject')", main)
        self.assertIn("serapiI18n", preload)
        self.assertIn("__SERAPI_I18N", inject)


if __name__ == "__main__":
    program = unittest.main(verbosity=2, exit=False)
    if program.result.wasSuccessful():
        print("I18N_TEST: PASS")
    sys.exit(0 if program.result.wasSuccessful() else 1)
