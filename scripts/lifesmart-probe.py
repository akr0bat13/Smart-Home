#!/usr/bin/env python3
"""Read-only LifeSmart hub probe for a MacBook in the home LAN. Sends NO control commands.

Modes (--mode):
  check   TCP connect to hub:8888 only, no credentials (default)
  list    one login + device list
  state   list + current values of every device channel
  listen  state + print push events for --seconds (default 60, max 600); no polling, no reconnect
Password: hidden prompt or env LS_LOCAL_PASSWORD; never printed or stored. ONE login attempt, no retries.
--report FILE writes an anonymised JSON (device ids/hub node replaced by a short hash).
Needs a clone of MapleEve/lifesmart-for-homeassistant (--lib .../custom_components/lifesmart); only core/protocol.py is loaded.
Tested against library commit 4e650ac586fafa95bc937368c292c7e169707e40.
"""
import argparse, asyncio, getpass, hashlib, json, os, sys, time, types

if sys.version_info < (3, 9):
    sys.exit("Python 3.9+ required")

ap = argparse.ArgumentParser()
ap.add_argument("host")
ap.add_argument("--port", type=int, default=8888)
ap.add_argument("--mode", choices=["check", "list", "state", "listen"], default="check")
ap.add_argument("--login", action="store_true", help="alias for --mode list (kept for old command)")
ap.add_argument("--user", default="admin")
ap.add_argument("--lib")
ap.add_argument("--seconds", type=int, default=60)
ap.add_argument("--report")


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


def selfcheck():
    assert parse_schg({"A/me/ep/D1/m/G": {"chg": {"val": 0}}, "A/ep/D2/m/BAT": {"chg": {"val": 90}}, "bad": {}}) == [("D1", "G", {"val": 0}), ("D2", "BAT", {"val": 90})]
    assert channels({"_chd": {"m": {"_chd": {"G": {"val": 1}}}}}) == {"G": {"val": 1}}
    assert channels({}) == {}
    print("selfcheck ok")


async def main(a):
    try:
        r, w = await asyncio.wait_for(asyncio.open_connection(a.host, a.port), 5)
    except Exception as e:
        print(f"CHECK FAIL: {a.host}:{a.port} not reachable ({type(e).__name__})"); return 1
    print(f"CHECK OK: {a.host}:{a.port} accepts TCP")
    if a.mode == "check":
        w.close(); return 0
    if not a.lib:
        print("--lib required"); w.close(); return 2
    p = load_protocol(a.lib)
    pwd = os.environ.get("LS_LOCAL_PASSWORD") or getpass.getpass("Local hub password (hidden): ")
    proto, fac = p.LifeSmartProtocol(), p.LifeSmartPacketFactory("", "")
    w.write(fac.build_login_packet(a.user, pwd)); await w.drain()
    del pwd
    buf = b""

    async def msg(timeout=10):
        nonlocal buf
        while True:
            try:
                buf, m = proto.decode(buf); return m
            except EOFError:  # incomplete packet
                chunk = await asyncio.wait_for(r.read(65536), timeout)
                if not chunk: raise ConnectionError("closed by hub")
                buf += chunk

    try:
        ret = (await msg())[1].get("ret")
        if ret is None:
            print("LOGIN FAIL (credentials rejected). Stopping; not retrying."); return 3
        print("LOGIN OK")
        w.write(fac.build_get_config_packet(ret[4]["base"][1])); await w.drain()
        # ponytail: assumes the next packet is the device list; pushes arriving earlier are skipped
        eps = {}
        for _ in range(5):
            eps = ((await msg())[1].get("ret") or {}).get(1, {}).get("eps")
            if eps is not None: break
        eps = eps or {}
        ids = {d: "d" + hashlib.sha1(d.encode()).hexdigest()[:6] for d in eps}  # stable across runs, not reversible to the hub id
        print(f"DEVICES: {len(eps)}")
        rep = {"devices": [], "events": []}
        for d, dev in eps.items():
            ch = channels(dev)
            rep["devices"].append({"id": ids[d], "name": dev.get("name"), "cls": dev.get("cls"), "channels": ch})
            print(f"- {ids[d]} {dev.get('name')} | {dev.get('cls')} | channels: {sorted(ch)}")
            if a.mode in ("state", "listen"):
                for k, v in sorted(ch.items()): print(f"    {k}: {json.dumps(v, ensure_ascii=False, default=str)}")
        if a.mode == "listen":
            secs = max(1, min(a.seconds, 600)); end = time.time() + secs
            print(f"LISTEN {secs}s: physically open/close a door sensor now (Ctrl+C to stop)")
            while time.time() < end:
                try: m = await msg(max(0.5, end - time.time()))
                except asyncio.TimeoutError: break
                except ConnectionError as e: print(f"LISTEN stopped: {e} (no reconnect)"); break
                for d, ch, chg in parse_schg(m[1].get("_schg") or {}):
                    t = time.strftime("%H:%M:%S")
                    ev = {"t": t, "id": ids.get(d, "unknown"), "name": (eps.get(d) or {}).get("name"), "channel": ch, "chg": chg}
                    rep["events"].append(ev); print("EVENT", json.dumps(ev, ensure_ascii=False, default=str))
            print(f"EVENTS: {len(rep['events'])}")
        if a.report:
            with open(a.report, "w", encoding="utf-8") as f: json.dump(rep, f, ensure_ascii=False, indent=1, default=str)
            print(f"report written: {a.report} (no password, hub node or device ids)")
        return 0
    finally:
        w.close()


if __name__ == "__main__":
    if sys.argv[1:] == ["--selfcheck"]: selfcheck(); sys.exit(0)
    a = ap.parse_args()
    if a.login and a.mode == "check": a.mode = "list"
    try: sys.exit(asyncio.run(main(a)))
    except KeyboardInterrupt: print("stopped")
