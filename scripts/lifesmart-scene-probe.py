#!/usr/bin/env python3
"""One-off check: does the hub run a LifeSmart scene by name over the local protocol?
Sends exactly ONE scene-run packet (no retry, no loop), after you type YES, and prints what the hub answers.
Stop the agent first (two sessions at once are not needed). The hub password is read hidden and never printed or stored.
Usage: python3 scripts/lifesmart-scene-probe.py --hub 192.168.1.107 --lib /path/to/custom_components/lifesmart --scene "SH AC Off"
"""
import argparse, asyncio, getpass, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lifesmart_hub import load_protocol

SAFE = lambda s: isinstance(s, str) and 1 <= len(s) <= 40 and s.startswith(("SH AC ", "SH_AC_")) and all(c.isalnum() or c in " -_" for c in s)  # only scenes made for this app


async def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--hub", required=True); ap.add_argument("--lib", required=True)
    ap.add_argument("--scene", required=True); ap.add_argument("--port", type=int, default=8888); ap.add_argument("--user", default="admin")
    a = ap.parse_args()
    if not SAFE(a.scene): sys.exit('Scene name must start with "SH AC " or "SH_AC_" (a scene created for this app).')
    if input(f'Send ONE command: run scene "{a.scene}"? You must be next to the air conditioner. Type YES: ') != "YES": sys.exit("Cancelled.")
    password = os.environ.get("LS_LOCAL_PASSWORD") or getpass.getpass("Local hub password (hidden): ")
    proto = load_protocol(a.lib)
    r, w = await asyncio.wait_for(asyncio.open_connection(a.hub, a.port), 5)
    fac, p, buf = proto.LifeSmartPacketFactory("", ""), proto.LifeSmartProtocol(), b""

    async def msg(t):
        nonlocal buf
        while True:
            try: buf, m = p.decode(buf); return m
            except EOFError:
                c = await asyncio.wait_for(r.read(65536), t)
                if not c: raise ConnectionError("hub closed the connection")
                buf += c
    w.write(fac.build_login_packet(a.user, password)); await w.drain()
    ret = (await msg(10))[1].get("ret")
    if ret is None: sys.exit("Hub rejected the password. Not retrying (a wrong password could lock the hub).")
    fac.node, fac.node_agt = ret[4]["base"][1], (ret[4].get("agt") or {}).get(1, "")
    w.write(fac.build_set_scene_packet(a.scene)); await w.drain()
    print("Sent. Hub answers (first messages only):")
    try:
        for _ in range(4):
            m = (await msg(5))[1]
            print({k: m.get(k) for k in ("ret", "err", "act") if k in m} or "(push/state message)")
    except asyncio.TimeoutError: pass
    w.close(); print("Done. Did the air conditioner react? Tell Claude exactly what happened.")

asyncio.run(main())
