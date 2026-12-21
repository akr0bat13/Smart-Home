#!/usr/bin/env python3
"""Read-only LifeSmart hub probe, run on a MacBook in the home LAN. Sends NO commands.

Stage 1 (default, no credentials): TCP-connect to hub:8888 only.
Stage 2 (--login): ONE login attempt + one device-list request. Password comes from
env LS_LOCAL_PASSWORD or a hidden prompt; it is never printed. No retries (avoids lockout).
Needs a clone of github.com/MapleEve/lifesmart-for-homeassistant passed as --lib (only core/protocol.py is loaded).
"""
import argparse, asyncio, getpass, importlib.util, os, sys, types
from collections import Counter

ap = argparse.ArgumentParser()
ap.add_argument("host")
ap.add_argument("--port", type=int, default=8888)
ap.add_argument("--login", action="store_true")
ap.add_argument("--user", default="admin")
ap.add_argument("--lib", help="path to custom_components/lifesmart of the cloned repo")
a = ap.parse_args()


def load_protocol(lib):
    # protocol.py only needs `from ..const import SUBDEVICE_INDEX_KEY`; stub the package around it
    for name in ("lifesmart", "lifesmart.core"):
        sys.modules[name] = types.ModuleType(name); sys.modules[name].__path__ = []
    c = types.ModuleType("lifesmart.const"); c.SUBDEVICE_INDEX_KEY = "idx"; sys.modules["lifesmart.const"] = c
    # macOS system Python is 3.9: the library uses `list | bytes` annotations, so defer annotation evaluation
    src = "from __future__ import annotations\n" + open(os.path.join(lib, "core", "protocol.py"), encoding="utf-8").read()
    m = types.ModuleType("lifesmart.core.protocol"); sys.modules[m.__name__] = m
    exec(compile(src, "protocol.py", "exec"), m.__dict__)
    return m


async def main():
    try:
        r, w = await asyncio.wait_for(asyncio.open_connection(a.host, a.port), 5)
    except Exception as e:
        print(f"STAGE1 FAIL: {a.host}:{a.port} not reachable ({type(e).__name__})"); return 1
    print(f"STAGE1 OK: {a.host}:{a.port} accepts TCP")
    if not a.login:
        w.close(); return 0
    if not a.lib:
        print("--lib required for --login"); w.close(); return 2
    p = load_protocol(a.lib)
    pwd = os.environ.get("LS_LOCAL_PASSWORD") or getpass.getpass("Local hub password (hidden): ")
    proto, fac = p.LifeSmartProtocol(), p.LifeSmartPacketFactory("", "")
    w.write(fac.build_login_packet(a.user, pwd)); await w.drain()

    async def next_msg(buf):
        while True:
            try:
                return proto.decode(buf)
            except EOFError:  # incomplete packet
                chunk = await asyncio.wait_for(r.read(65536), 10)
                if not chunk: raise ConnectionError("closed by hub")
                buf += chunk
            # ponytail: assumes first packet is login reply, second is the device list (as in the HA integration)

    rest, msg = await next_msg(b"")
    ret = msg[1].get("ret")
    if ret is None:
        print("LOGIN FAIL (hub answered, credentials rejected). Stopping; not retrying."); w.close(); return 3
    node = ret[4]["base"][1]
    print("LOGIN OK")
    w.write(fac.build_get_config_packet(node)); await w.drain()
    _, msg = await next_msg(rest)
    eps = (msg[1].get("ret") or {}).get(1, {}).get("eps", {})
    kinds = Counter((d.get("cls") or "?") for d in eps.values())
    print(f"DEVICES: {len(eps)}")
    for k, n in sorted(kinds.items()): print(f"  {k}: {n}")
    for d in eps.values(): print("  -", d.get("name"), "|", d.get("cls"))
    w.close(); return 0

sys.exit(asyncio.run(main()))
