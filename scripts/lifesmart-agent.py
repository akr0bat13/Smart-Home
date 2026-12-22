#!/usr/bin/env python3
"""LifeSmart home agent (read-only). Reads the hub on the home network and pushes door-sensor changes to Smart Home over outbound HTTPS.

Run:  python3 scripts/lifesmart-agent.py --hub 192.168.1.107 --server https://<your-smart-home-host> --lib <path>/custom_components/lifesmart
Stop: Ctrl+C. Keep the Mac awake meanwhile:  caffeinate -i python3 scripts/lifesmart-agent.py ...
Secrets are asked once (hidden) or read from LS_LOCAL_PASSWORD / LS_AGENT_TOKEN, kept in memory only, never printed or written.
The hub password never leaves this machine. Nothing here can send a command to a device. Later it can run unchanged on a home server.
"""
import argparse, asyncio, getpass, json, os, signal, sys, urllib.error, urllib.request, uuid
from datetime import datetime, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lifesmart_hub import channels, load_protocol, parse_schg

VERSION = "1"
SENSORS = ("SL_SC_BG_V1", "SL_SC_BG")
OTHERS = {"SL_SW_CP3_V3": ("L1", "L2", "L3"), "SL_SW_MJ1_V1": ("P1",)}  # 3-gang switch and siren: their reported channel values, read-only
HEARTBEAT_S, KEEPALIVE_S, RESYNC_S = 60, 60, 6 * 3600
MAX_QUEUE = 500
RETRY_S = 30  # first wait before reconnecting to the hub; doubles up to 5 minutes


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def snapshot_of(eps):
    """Door sensors only: {id: {id, name, cls, g, volts}}; g is 0 (open) / 1 (closed) / None when the hub reports something else."""
    out = {}
    for d, dev in eps.items():
        if dev.get("cls") not in SENSORS: continue
        ch = channels(dev); g = (ch.get("G") or {}).get("val"); v = (ch.get("V") or {}).get("rv")
        out[d] = {"id": d, "name": str(dev.get("name") or d)[:80], "cls": dev["cls"], "g": g if g in (0, 1) else None, "volts": v if isinstance(v, (int, float)) else None}
    return out


def others_of(eps):
    """Switch channels and siren as the hub reports them: {id: {id, name, cls, ch: {L1: 0|1|None, ...}}}. Never sent back as a command."""
    out = {}
    for d, dev in eps.items():
        names = OTHERS.get(dev.get("cls"))
        if not names: continue
        ch = channels(dev)
        out[d] = {"id": d, "name": str(dev.get("name") or d)[:80], "cls": dev["cls"], "ch": {n: (ch.get(n) or {}).get("val") if (ch.get(n) or {}).get("val") in (0, 1) else None for n in names if n in ch}}
    return out


def changed_states(old, new):
    """A state that differs from what we last told the server means an event was missed: send a snapshot."""
    return any(old.get(k, {}).get("g") != v["g"] for k, v in new.items()) or set(old) != set(new)


class Agent:
    def __init__(self, a, token, password, proto):
        self.a, self.token, self.password, self.proto = a, token, password, proto
        self.session, self.seq, self.queue, self.hub = uuid.uuid4().hex[:16], 0, [], "down"
        self.sent = {}        # last snapshot the server has
        self.pending_snapshot = None
        self.sent_others, self.pending_others = {}, None
        self.wake = asyncio.Event()
        self.stop = False

    # --- server side
    def _post(self, body):
        req = urllib.request.Request(self.a.server.rstrip("/") + "/api/agent/lifesmart", json.dumps(body).encode(), {"content-type": "application/json", "authorization": "Bearer " + self.token})
        with urllib.request.urlopen(req, timeout=15) as r:
            return json.load(r)

    async def flush(self):
        """One message: heartbeat + pending snapshot + queued events. Kept on failure and resent later with the same numbers (the server drops repeats)."""
        body = {"session": self.session, "version": VERSION, "hub": self.hub}
        snap, events = self.pending_snapshot, self.queue[:100]
        if snap is not None: body["snapshot"] = list(snap.values())
        oth = self.pending_others
        if oth is not None: body["devices"] = list(oth.values())
        if events: body["events"] = events
        try:
            await asyncio.to_thread(self._post, body)
        except urllib.error.HTTPError as e:
            if e.code == 401: print("Server rejected the agent token (revoked or replaced). Stopping."); self.stop = True; self.wake.set(); return
            print(f"server answered {e.code}; will retry"); return
        except Exception as e:  # network down: try again on the next beat, no tight loop
            print(f"server unreachable ({type(e).__name__}); will retry"); return
        del self.queue[:len(events)]
        if snap is not None: self.sent, self.pending_snapshot = snap, None
        if oth is not None: self.sent_others, self.pending_others = oth, None

    async def pump(self):
        while not self.stop:
            try: await asyncio.wait_for(self.wake.wait(), HEARTBEAT_S)
            except asyncio.TimeoutError: pass
            self.wake.clear()
            await self.flush()
            await asyncio.sleep(1)  # events arriving in bursts (door bounce) go out together

    # --- hub side
    def event(self, dev, val):
        self.seq += 1
        self.queue.append({"seq": self.seq, "id": dev, "at": now_iso(), "val": val})
        del self.queue[:-MAX_QUEUE]
        self.wake.set()

    async def hub_session(self):
        r, w = await asyncio.wait_for(asyncio.open_connection(self.a.hub, self.a.port), 5)
        fac, proto, buf = self.proto.LifeSmartPacketFactory("", ""), self.proto.LifeSmartProtocol(), b""
        try:
            w.write(fac.build_login_packet(self.a.user, self.password)); await w.drain()

            async def msg(timeout):
                nonlocal buf
                while True:
                    try: buf, m = proto.decode(buf); return m
                    except EOFError:
                        chunk = await asyncio.wait_for(r.read(65536), timeout)
                        if not chunk: raise ConnectionError("hub closed the connection")
                        buf += chunk

            ret = (await msg(10))[1].get("ret")
            if ret is None: raise PermissionError("hub rejected the local password")
            node = ret[4]["base"][1]
            w.write(fac.build_get_config_packet(node)); await w.drain()
            last_sync, quiet = asyncio.get_event_loop().time(), 0
            while not self.stop:
                try:
                    m = await msg(KEEPALIVE_S); quiet = 0
                except asyncio.TimeoutError:
                    quiet += 1
                    if quiet > 3: raise ConnectionError("hub silent")
                    w.write(fac.build_get_config_packet(node)); await w.drain(); continue  # the reply doubles as a state check
                body = m[1]
                eps = (body.get("ret") or {}).get(1, {}).get("eps") if isinstance(body.get("ret"), dict) else None
                if eps is not None:
                    snap = snapshot_of(eps); oth = others_of(eps)
                    if self.hub != "up" or oth != (self.sent_others if self.pending_others is None else self.pending_others): self.pending_others = oth
                    if self.hub != "up" or changed_states(self.sent if self.pending_snapshot is None else self.pending_snapshot, snap) or asyncio.get_event_loop().time() - last_sync > RESYNC_S:
                        self.pending_snapshot, last_sync = snap, asyncio.get_event_loop().time()
                    self.hub = "up"; self.wake.set()
                for dev, ch, chg in parse_schg(body.get("_schg") or {}):
                    if ch == "G" and "val" in chg and chg["val"] in (0, 1): self.event(dev, chg["val"])
                    elif ch in ("L1", "L2", "L3", "P1") and "val" in chg: w.write(fac.build_get_config_packet(node)); await w.drain()  # a switch/siren changed: read the full state now
        finally:
            w.close()

    async def run(self):
        delay = RETRY_S
        while not self.stop:
            try:
                print("connecting to the hub..."); started = asyncio.get_event_loop().time()
                await self.hub_session()
            except PermissionError as e:
                self.hub = "auth"; print(f"{e}. Not retrying (a wrong password could lock the hub)."); self.wake.set(); await asyncio.sleep(2); self.stop = True; return
            except (ConnectionError, OSError, asyncio.TimeoutError) as e:
                print(f"hub link lost: {type(e).__name__}")
            self.hub = "down"; self.wake.set()
            if asyncio.get_event_loop().time() - started > 600: delay = RETRY_S
            if self.stop: return
            print(f"retry in {delay}s"); await asyncio.sleep(delay); delay = min(delay * 2, 300)


def selfcheck():
    a = {"d1": {"g": 1}}; assert not changed_states(a, {"d1": {"g": 1}}) and changed_states(a, {"d1": {"g": 0}}) and changed_states(a, {})
    eps = {"d1": {"cls": "SL_SC_BG_V1", "name": "1CUBE", "_chd": {"m": {"_chd": {"G": {"val": 0}, "V": {"rv": 3.04}}}}}, "d2": {"cls": "SL_SW_MJ1_V1", "name": "siren"}, "d3": {"cls": "SL_SC_BG_V1", "name": "x", "_chd": {"m": {"_chd": {"G": {"val": 7}}}}}}
    s = snapshot_of(eps); assert set(s) == {"d1", "d3"} and s["d1"] == {"id": "d1", "name": "1CUBE", "cls": "SL_SC_BG_V1", "g": 0, "volts": 3.04} and s["d3"]["g"] is None
    sw = {"s": {"cls": "SL_SW_CP3_V3", "name": "Smart Light Switch", "_chd": {"m": {"_chd": {"L1": {"val": 0}, "L2": {"val": 1}, "L3": {"val": 9}, "K": {"val": 1}}}}}, "p": {"cls": "SL_SW_MJ1_V1", "name": "siren!!", "_chd": {"m": {"_chd": {"P1": {"val": 0}}}}}}
    o = others_of(sw); assert o["s"]["ch"] == {"L1": 0, "L2": 1, "L3": None} and o["p"]["ch"] == {"P1": 0} and "K" not in o["s"]["ch"]
    print("selfcheck ok")


async def main():
    ap = argparse.ArgumentParser(description="LifeSmart home agent (read-only)")
    ap.add_argument("--hub", required=True); ap.add_argument("--server", required=True); ap.add_argument("--lib", required=True)
    ap.add_argument("--port", type=int, default=8888); ap.add_argument("--user", default="admin")
    a = ap.parse_args()
    if not (a.server.startswith("https://") or a.server.startswith("http://localhost") or a.server.startswith("http://127.0.0.1")): sys.exit("--server must be https://")
    token = os.environ.get("LS_AGENT_TOKEN") or getpass.getpass("Agent token (hidden): ")
    password = os.environ.get("LS_LOCAL_PASSWORD") or getpass.getpass("Local hub password (hidden): ")
    agent = Agent(a, token, password, load_protocol(a.lib))
    loop = asyncio.get_event_loop()
    pump = asyncio.create_task(agent.pump()); runner = asyncio.create_task(agent.run())
    def halt(): agent.stop = True; runner.cancel(); pump.cancel()
    for sig in (signal.SIGINT, signal.SIGTERM): loop.add_signal_handler(sig, halt)
    print("agent running; Ctrl+C to stop. Read-only: no command is ever sent to a device.")
    await asyncio.wait({runner, pump}, return_when=asyncio.FIRST_COMPLETED)
    agent.stop = True; runner.cancel(); pump.cancel()
    agent.hub = "auth" if agent.hub == "auth" else "down"; agent.stop = False; await agent.flush()  # last word: the server learns we left
    print("stopped")


if __name__ == "__main__":
    if sys.argv[1:] == ["--selfcheck"]: selfcheck()
    else: asyncio.run(main())
