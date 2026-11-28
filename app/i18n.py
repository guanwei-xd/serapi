# -*- coding: utf-8 -*-
"""界面文案加载器（不依赖 PyQt，测试与 sidecar 都可直接用）。

约定见 docs/i18n.md：
  - 原文 zh-CN；en 是译文与工具链基准。
  - 缺 key 先回退 zh-CN，仍未命中则记 warning 并返回空串，绝不把 key 名渲染到界面。
  - 语言清单只读 i18n/locales.json；新增语种不需要改代码。
"""
from __future__ import annotations

import json
import logging
import os
import re
import sys
import threading
from pathlib import Path

LOG = logging.getLogger(__name__)

SOURCE_DEFAULT = "zh-CN"
NAMESPACE_ORDER = ("app", "inject", "electron")

_lock = threading.RLock()
_state = {
    "root": None,
    "source": SOURCE_DEFAULT,
    "fallback": SOURCE_DEFAULT,
    "locale": SOURCE_DEFAULT,
    "enabled": [SOURCE_DEFAULT],
    "messages": {},
    "loaded": False,
}


def resource_root() -> Path:
    """i18n 目录：源码态是仓库根/i18n，PyInstaller 冻结态是 _MEIPASS/i18n。"""
    override = os.environ.get("SERAPI_I18N_DIR")
    if override:
        return Path(override)
    if getattr(sys, "frozen", False):
        base = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent.parent))
    else:
        base = Path(__file__).resolve().parent.parent
    return base / "i18n"


def read_catalog(path) -> object:
    """读取一个 catalog JSON 文件（UTF-8）。"""
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def load_locales(root=None) -> dict:
    """读取 i18n/locales.json；缺文件或结构不对时抛异常，由调用方决定降级。"""
    data = read_catalog(Path(root or resource_root()) / "locales.json")
    if not isinstance(data, dict):
        raise ValueError("locales.json 顶层必须是对象")
    return data


def flatten_catalog(node, prefix="") -> dict:
    """把嵌套 catalog 摊平成 {\"domain.key\": 叶子值}；非对象节点按叶子处理。"""
    flat = {}
    _flatten_into(node, prefix, flat)
    return flat


def _flatten_into(node, prefix, flat):
    if not isinstance(node, dict):
        flat[prefix] = node
        return
    for key, child in node.items():
        path = f"{prefix}.{key}" if prefix else str(key)
        _flatten_into(child, path, flat)


# Anything that looks like a format field but is not a plain `{name}`: a Python
# conversion (`{host!r}`), a spec (`{n:>3}`), or an attribute/index path
# (`{a.b}`). The runtime leaves those literal, so a catalog containing one would
# print the braces to the user.
_FIELD_LIKE = re.compile(r"\{([A-Za-z_][A-Za-z0-9_]*[!:.][^}]*)\}")


def placeholders(template: str) -> set:
    """`{name}` placeholders used by the template.

    Same regex as `_format`, so the checker and the runtime agree on what a
    placeholder is. Prose braces (`{not a name}`, `{0}`) are not placeholders.
    """
    return {name for name in _PLACEHOLDER.findall(template)}


def template_problems(template: str) -> list:
    """Reasons a catalog string would not render as written.

    Kept separate from `placeholders()` because these are mistakes, not fields:
    an unbalanced brace, or a Python-style field that the runtime will not fill.
    """
    problems = []
    rest = _PLACEHOLDER.sub("", template)
    if rest.count("{") != rest.count("}"):
        problems.append(f"unbalanced braces in {template!r}")
    problems.extend(f"unsupported field {match!r}" for match in _FIELD_LIKE.findall(template))
    return problems


def configure(locale=None, root=None) -> str:
    """加载语言清单与 catalog 并切换界面语言；返回实际生效的 locale。"""
    root_path = Path(root) if root is not None else resource_root()
    meta = {}
    try:
        meta = load_locales(root_path)
    except (OSError, ValueError) as exc:
        LOG.warning("i18n: cannot read %s: %s", root_path / "locales.json", exc)

    source = str(meta.get("source") or SOURCE_DEFAULT)
    fallback = str(meta.get("fallback") or source)
    enabled = [str(x) for x in (meta.get("enabled") or [source]) if str(x)]
    if not enabled:
        enabled = [source]
    if source not in enabled:
        enabled.insert(0, source)
    if fallback not in enabled:
        enabled.append(fallback)

    requested = str(locale).strip() if locale else fallback
    if requested not in enabled:
        if locale:
            LOG.warning("i18n: locale %r is not enabled; using %s", locale, fallback)
        requested = fallback

    messages = _load_messages(root_path, enabled)
    with _lock:
        _state.update({
            "root": root_path,
            "source": source,
            "fallback": fallback,
            "locale": requested,
            "enabled": enabled,
            "messages": messages,
            "loaded": True,
        })
    return requested


def current_locale() -> str:
    _ensure_loaded()
    with _lock:
        return _state["locale"]


def enabled_locales() -> list:
    _ensure_loaded()
    with _lock:
        return list(_state["enabled"])


def tr(key, **params) -> str:
    """取当前语言的文案并替换 {name} 占位符；缺 key 返回空串（不泄露 key 名）。"""
    name = str(key or "")
    if not name:
        return ""
    _ensure_loaded()
    state = _snapshot()
    for loc in _locale_chain(state["locale"], state["fallback"], state["source"]):
        catalog = state["messages"].get(loc) or {}
        template = _lookup(catalog, name)
        if template is not None:
            return _format(template, name, params)
    LOG.warning("i18n: missing key %r (locale %s)", name, state["locale"])
    return ""


def js_bootstrap(namespace="inject", locale=None) -> str:
    """把当前语言（及回退语言）的 catalog 序列化成一段注入脚本。"""
    _ensure_loaded()
    state = _snapshot()
    active = locale or state["locale"]
    payload = {
        "locale": active,
        "fallback": state["fallback"],
        "namespace": namespace,
        "messages": {
            loc: dict((state["messages"].get(loc) or {}).get(namespace) or {})
            for loc in state["enabled"]
        },
    }
    return "window.__SERAPI_I18N = " + json.dumps(payload, ensure_ascii=True, sort_keys=True) + ";"


def _ensure_loaded():
    with _lock:
        loaded = _state["loaded"]
    if not loaded:
        configure(None)


def _snapshot() -> dict:
    with _lock:
        return {
            "source": _state["source"],
            "fallback": _state["fallback"],
            "locale": _state["locale"],
            "enabled": list(_state["enabled"]),
            "messages": _state["messages"],
        }


def _locale_chain(locale, fallback, source):
    chain = []
    for loc in (locale, fallback, source):
        if loc and loc not in chain:
            chain.append(loc)
    return chain


def _lookup(catalog: dict, key: str):
    for ns in NAMESPACE_ORDER:
        messages = catalog.get(ns) or {}
        if key in messages:
            return messages[key]
    for ns, messages in catalog.items():
        if ns not in NAMESPACE_ORDER and key in messages:
            return messages[key]
    return None


# Only `{name}`-shaped placeholders are substituted, exactly like the three JS
# copies. Anything else (a `{0}` or a brace that is prose) stays literal, so a
# catalog line containing braces still renders as written.
_PLACEHOLDER = re.compile(r"\{([A-Za-z_][A-Za-z0-9_]*)\}")


def _format(template: str, key: str, params: dict) -> str:
    values = params or {}
    missing = []

    def replace(match):
        name = match.group(1)
        if name in values:
            return str(values[name])
        if name not in missing:
            missing.append(name)
        return ""

    out = _PLACEHOLDER.sub(replace, template)
    if missing:
        LOG.warning("i18n: %r is missing parameter(s) %s; placeholder dropped",
                    key, ", ".join(missing))
    return out


def _discover_namespaces(root: Path, locales) -> list:
    found = set()
    for loc in locales:
        folder = root / loc
        if folder.is_dir():
            found.update(p.stem for p in folder.glob("*.json"))
    return sorted(found)


def _load_messages(root: Path, locales) -> dict:
    result = {loc: {} for loc in locales}
    for ns in _discover_namespaces(root, locales):
        for loc in locales:
            path = root / loc / f"{ns}.json"
            if not path.is_file():
                LOG.warning("i18n: missing catalog %s", path)
                continue
            try:
                raw = read_catalog(path)
            except (OSError, ValueError) as exc:
                LOG.warning("i18n: bad catalog %s: %s", path, exc)
                continue
            flat = {}
            for key, value in flatten_catalog(raw).items():
                if isinstance(value, str):
                    flat[key] = value
                else:
                    LOG.warning("i18n: %s: %s is not a string", path, key)
            result[loc][ns] = flat
    return result
