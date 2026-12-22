"""Shared bits of the LifeSmart local scripts (probe and agent): loading the community protocol library and reading its packets."""
import os, sys, types


def load_protocol(lib):
    # protocol.py only needs `from ..const import SUBDEVICE_INDEX_KEY`; stub the package around it
    for name in ("lifesmart", "lifesmart.core"):
        sys.modules[name] = types.ModuleType(name); sys.modules[name].__path__ = []
    c = types.ModuleType("lifesmart.const"); c.SUBDEVICE_INDEX_KEY = "idx"; sys.modules["lifesmart.const"] = c
    # macOS system Python is 3.9: the library uses `list | bytes` annotations, so defer their evaluation
    src = "from __future__ import annotations\n" + open(os.path.join(lib, "core", "protocol.py"), encoding="utf-8").read()
    m = types.ModuleType("lifesmart.core.protocol"); sys.modules[m.__name__] = m
    exec(compile(src, "protocol.py", "exec"), m.__dict__)
    return m


def channels(dev):
    """{channel: {val, type, ...}} from a device record of the get_config reply."""
    return (dev.get("_chd") or {}).get("m", {}).get("_chd", {}) or {}


def parse_schg(schg):
    """Push event keys 'agt/me/ep/<dev>/m/<ch>' (or 5-part legacy) -> [(dev, ch, changed values)]."""
    out = []
    for key, data in schg.items():
        p = key.split("/") if isinstance(key, str) else []
        if len(p) == 6 and p[1:3] == ["me", "ep"] and p[4] == "m": out.append((p[3], p[5], data.get("chg", {})))
        elif len(p) == 5 and p[1] == "ep" and p[3] == "m": out.append((p[2], p[4], data.get("chg", {})))
    return out
