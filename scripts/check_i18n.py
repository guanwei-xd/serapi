#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""i18n catalog 静态检查：key 齐平、类型冲突、占位符一致、空值。

用法：
    python scripts/check_i18n.py
    python scripts/check_i18n.py --root /path/to/i18n-parent

"与源语言完全相同"只告警；发现错误时退出码为 1。
"""
import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.i18n import placeholders, read_catalog, template_problems  # noqa: E402


class Report:
    def __init__(self):
        self.errors = []
        self.warnings = []

    @property
    def ok(self):
        return not self.errors

    def error(self, message):
        self.errors.append(message)

    def warn(self, message):
        self.warnings.append(message)


def _collect(node, prefix, leaves, objects, report, where):
    if not isinstance(node, dict):
        report.error(f"{where}: top level must be an object")
        return
    for raw_key, value in node.items():
        key = str(raw_key)
        path = f"{prefix}.{key}" if prefix else key
        if not key.strip():
            report.error(f"{where}: empty key name")
            continue
        if path in leaves or path in objects:
            report.error(f"{where}: duplicate key path {path}")
            continue
        if isinstance(value, dict):
            objects.add(path)
            _collect(value, path, leaves, objects, report, where)
        else:
            leaves[path] = value


def _validate_meta(meta, report):
    if not isinstance(meta, dict):
        report.error("locales.json: top level must be an object")
        return None
    source = meta.get("source")
    fallback = meta.get("fallback")
    enabled = meta.get("enabled")
    if not isinstance(source, str) or not source.strip():
        report.error("locales.json: source must be a non-empty string")
    if not isinstance(fallback, str) or not fallback.strip():
        report.error("locales.json: fallback must be a non-empty string")
    if not isinstance(enabled, list) or not enabled:
        report.error("locales.json: enabled must be a non-empty list")
        return None
    locales = []
    for item in enabled:
        if not isinstance(item, str) or not item.strip():
            report.error(f"locales.json: enabled contains invalid locale {item!r}")
            continue
        if item in locales:
            report.error(f"locales.json: duplicate enabled locale {item}")
            continue
        locales.append(item)
    if not locales:
        return None
    if source not in locales:
        report.error(f"locales.json: source {source!r} is not enabled")
    if fallback not in locales:
        report.error(f"locales.json: fallback {fallback!r} is not enabled")
    return source, fallback, locales


def check(root=ROOT / "i18n"):
    report = Report()
    root = Path(root)
    meta_path = root / "locales.json"
    try:
        meta = read_catalog(meta_path)
    except FileNotFoundError:
        report.error(f"{meta_path}: file not found")
        return report
    except (OSError, ValueError) as exc:
        report.error(f"{meta_path}: cannot read JSON: {exc}")
        return report

    validated = _validate_meta(meta, report)
    if validated is None:
        return report
    source, _fallback, locales = validated

    for loc in locales:
        if not (root / loc).is_dir():
            report.error(f"missing locale directory: {loc}")
    for child in sorted(root.iterdir()):
        if child.is_dir() and child.name not in locales:
            report.warn(f"locale directory not enabled: {child.name}")

    namespaces = set()
    for loc in locales:
        folder = root / loc
        if folder.is_dir():
            namespaces.update(p.stem for p in folder.glob("*.json"))
    if not namespaces:
        report.error("no namespace catalogs found")
        return report

    seen_keys = {loc: {} for loc in locales}
    for ns in sorted(namespaces):
        leaves = {}
        objects = {}
        for loc in locales:
            path = root / loc / f"{ns}.json"
            where = f"{loc}/{ns}.json"
            leaves[loc] = {}
            objects[loc] = set()
            if not path.is_file():
                report.error(f"{where}: file not found")
                continue
            try:
                data = read_catalog(path)
            except (OSError, ValueError) as exc:
                report.error(f"{where}: cannot read JSON: {exc}")
                continue
            _collect(data, "", leaves[loc], objects[loc], report, where)
            for key in leaves[loc]:
                seen_keys[loc].setdefault(key, []).append(ns)

        conflict_paths = set()
        for loc_a in locales:
            for loc_b in locales:
                if loc_a == loc_b:
                    continue
                for path in objects[loc_a] & set(leaves[loc_b]):
                    conflict_paths.add(path)
                    report.error(
                        f"{ns}: {path} is an object in {loc_a} but a string in {loc_b}")

        keys = set()
        for loc in locales:
            keys.update(leaves[loc])
        for loc in locales:
            for key in sorted(keys - set(leaves[loc])):
                if key in conflict_paths:
                    continue
                report.error(f"{ns}: missing key in {loc}: {key}")

        source_leaves = leaves.get(source) or {}
        for loc in locales:
            for key, value in leaves[loc].items():
                if not isinstance(value, str):
                    report.error(
                        f"{ns}: {key} in {loc} must be a string, got {type(value).__name__}")
                    continue
                if not value.strip():
                    report.error(f"{ns}: {key} in {loc} is empty")
                problems = template_problems(value)
                for problem in problems:
                    report.error(f"{ns}: {key} in {loc}: {problem}")
                if problems:
                    continue
                fields = placeholders(value)
                source_value = source_leaves.get(key)
                if isinstance(source_value, str):
                    source_problems = template_problems(source_value)
                    for problem in source_problems:
                        report.error(f"{ns}: {key} in {source}: {problem}")
                    if source_problems:
                        continue
                    source_fields = placeholders(source_value)
                    if fields != source_fields:
                        report.error(
                            f"{ns}: {key} in {loc} placeholders {sorted(fields)} "
                            f"!= source {sorted(source_fields)}")
                if loc != source and source_value == value:
                    report.warn(f"{ns}: {key} in {loc} is identical to {source}")

    for loc in locales:
        for key, owners in sorted(seen_keys[loc].items()):
            if len(owners) > 1:
                report.warn(
                    f"{loc}: key {key} appears in multiple namespaces: {', '.join(owners)}")

    return report


def main(argv=None):
    parser = argparse.ArgumentParser(description="检查 Serapi i18n catalog")
    parser.add_argument("--root", default=str(ROOT / "i18n"),
                        help="包含 locales.json 的目录（默认仓库 i18n/）")
    args = parser.parse_args(argv)
    report = check(Path(args.root))
    for message in report.warnings:
        print(f"WARN {message}")
    for message in report.errors:
        print(f"ERROR {message}")
    status = "PASS" if report.ok else "FAIL"
    print(f"I18N CHECK: {status} "
          f"({len(report.errors)} errors, {len(report.warnings)} warnings)")
    return 0 if report.ok else 1


if __name__ == "__main__":
    sys.exit(main())
