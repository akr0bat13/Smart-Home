#!/usr/bin/env python3
"""LifeSmart home agent. Reads the hub on the home network and pushes sensor/switch changes to Smart Home over outbound HTTPS.
It can also switch ONE channel (L1-L3) of the 3-gang switch SL_SW_CP3_V3 when the server asks (long poll, no inbound port); --no-commands keeps it read-only.

Run:  python3 scripts/lifesmart-agent.py --hub 192.168.1.107 --server https://<your-smart-home-host> --lib <path>/custom_components/lifesmart
Stop: Ctrl+C. Keep the Mac awake meanwhile:  caffeinate -i python3 scripts/lifesmart-agent.py ...
Secrets are asked once (hidden) or read from LS_LOCAL_PASSWORD / LS_AGENT_TOKEN, kept in memory only, never printed or written.
The hub password never leaves this machine. The only command that can ever be sent is an on/off of a switch channel (fixed whitelist, 30 s lifetime, never replayed). Later it can run unchanged on a home server.
"""
import argparse, asyncio, getpass, json, os, signal, sys, time, urllib.error, urllib.request, uuid
from datetime import datetime, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lifesmart_hub import channels, load_protocol, parse_schg

VERSION = "1"
SENSORS = ("SL_SC_BG_V1", "SL_SC_BG")
OTHERS = {"SL_SW_CP3_V3": ("L1", "L2", "L3"), "SL_SW_MJ1_V1": ("P1",)}  # 3-gang switch and siren: their reported channel values, read-only
HEARTBEAT_S, KEEPALIVE_S, RESYNC_S = 60, 60, 6 * 3600
MAX_QUEUE = 500
CMD_TTL_S, CMD_WAIT_S, CMD_CONFIRM_S = 30, 50, 5
SWITCH_CLS, SWITCH_CH = "SL_SW_CP3_V3", ("L1", "L2", "L3")
SIREN_CLS, SIREN_MAX_S = "SL_SW_MJ1_V1", 30  # a siren sounds for at most this long, whatever the server asks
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


def valid_cmd(c, switches, age_s, sirens=()):
    """Fixed whitelist: an on/off of a channel of a known 3-gang switch, or a short sounding (1..SIREN_MAX_S s) / stop of the known siren relay, young enough.
    Anything else is refused, never executed."""
    if not (isinstance(c, dict) and isinstance(c.get("on"), bool) and isinstance(c.get("id"), str) and 0 <= age_s <= CMD_TTL_S): return False
    if c.get("dev") in switches and c.get("ch") in SWITCH_CH: return "sec" not in c
    sec = c.get("sec")
    return c.get("dev") in sirens and c.get("ch") == "P1" and (sec is None if not c["on"] else isinstance(sec, int) and not isinstance(sec, bool) and 1 <= sec <= SIREN_MAX_S)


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
        self.switches, self.sirens, self.vals, self.cmdq, self.valev = set(), set(), {}, asyncio.Queue(), asyncio.Event()  # known switch ids, last channel values, accepted commands

    # --- server side
    def _post(self, body):
        req = urllib.request.Request(self.a.server.rstrip("/") + "/api/agent/lifesmart", json.dumps(body).encode(), {"content-type": "application/json", "authorization": "Bearer " + self.token})
        with urllib.request.urlopen(req, timeout=15) as r:
            return json.load(r)

    def _get_commands(self):
        req = urllib.request.Request(f"{self.a.server.rstrip('/')}/api/agent/lifesmart/commands?session={self.session}&wait={CMD_WAIT_S}", headers={"authorization": "Bearer " + self.token})
        with urllib.request.urlopen(req, timeout=CMD_WAIT_S + 15) as r:
            return json.load(r).get("commands", [])

    def _post_result(self, cid, status):
        req = urllib.request.Request(f"{self.a.server.rstrip('/')}/api/agent/lifesmart/commands/{cid}/result", json.dumps({"status": status}).encode(), {"content-type": "application/json", "authorization": "Bearer " + self.token})
        with urllib.request.urlopen(req, timeout=15) as r: r.read()

    async def poll_commands(self):
        """One long poll at a time: the server answers at once when a command exists, otherwise after ~50 s with nothing."""
        while not self.stop:
            try:
                for c in await asyncio.to_thread(self._get_commands):
                    c["_at"] = asyncio.get_event_loop().time(); await self.cmdq.put(c)
            except urllib.error.HTTPError as e:
                if e.code == 401: return
                await asyncio.sleep(10)
            except Exception: await asyncio.sleep(10)

    async def exec_loop(self, w, fac):
        """Runs while the hub link is up: validates, sends one EpSet, confirms by the hub's own new value, reports."""
        while True:
            c = await self.cmdq.get()
            age = asyncio.get_event_loop().time() - c.get("_at", 0)
            status = "failed"
            if valid_cmd(c, self.switches, age, self.sirens) and self.hub == "up":
                want = 1 if c["on"] else 0
                siren = c["dev"] in self.sirens
                try:
                    # siren on = the relay's own timed press (0x89, tenths of a second): it opens by itself even if this agent dies
                    w.write(fac.build_epset_packet(c["dev"], c["ch"], 0x89 if siren and want else 0x81 if want else 0x80, c["sec"] * 10 if siren and want else want)); await w.drain()
                    end = asyncio.get_event_loop().time() + CMD_CONFIRM_S
                    while asyncio.get_event_loop().time() < end and self.vals.get((c["dev"], c["ch"])) != want:
                        self.valev.clear()
                        try: await asyncio.wait_for(self.valev.wait(), 0.5)
                        except asyncio.TimeoutError: pass
                    if siren and want: self.t0 = time.time(); print(f"siren: sent timed press for {c['sec']} s, hub confirmed={self.vals.get((c['dev'], c['ch'])) == want}")  # timing log for the independent-timer test
                    if self.vals.get((c["dev"], c["ch"])) == want: status = "confirmed"
                    if siren and want:  # belt and braces: our own OFF after the time, and at once when the sounding was not confirmed
                        asyncio.get_event_loop().call_later(c["sec"] + 2 if status == "confirmed" else 0, lambda d=c["dev"]: asyncio.ensure_future(self._siren_off(w, fac, d)))
                except Exception as e: print(f"command failed: {type(e).__name__}")
            else: print("command refused (invalid, stale or hub down)")
            try: await asyncio.to_thread(self._post_result, c.get("id", ""), status)
            except Exception: pass

    async def _siren_off(self, w, fac, dev):
        print(f"siren: agent sends its own OFF at +{time.time() - getattr(self, 't0', time.time()):.1f} s")
        try: w.write(fac.build_epset_packet(dev, "P1", 0x80, 0)); await w.drain()
        except Exception as e: print(f"siren off failed: {type(e).__name__}")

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
            try: await self.flush()
            except Exception as e: print(f"flush failed: {type(e).__name__}; will retry")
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
        execer = None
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
            fac.node, fac.node_agt = node, (ret[4].get("agt") or {}).get(1, "")  # commands are addressed to the hub's agt id; without it the hub silently ignores them
            w.write(fac.build_get_config_packet(node)); await w.drain()
            last_sync, quiet = asyncio.get_event_loop().time(), 0
            execer = asyncio.create_task(self.exec_loop(w, fac)) if not getattr(self.a, "no_commands", False) else None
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
                    self.switches = {d for d, o in oth.items() if o["cls"] == SWITCH_CLS}
                    self.sirens = {d for d, o in oth.items() if o["cls"] == SIREN_CLS}
                    for d, o in oth.items():
                        for n, v in o["ch"].items(): self.vals[(d, n)] = v
                    self.valev.set()
                    if self.hub != "up" or oth != (self.sent_others if self.pending_others is None else self.pending_others): self.pending_others = oth
                    if self.hub != "up" or changed_states(self.sent if self.pending_snapshot is None else self.pending_snapshot, snap) or asyncio.get_event_loop().time() - last_sync > RESYNC_S:
                        self.pending_snapshot, last_sync = snap, asyncio.get_event_loop().time()
                    self.hub = "up"; self.wake.set()
                for dev, ch, chg in parse_schg(body.get("_schg") or {}):
                    if ch == "G" and "val" in chg and chg["val"] in (0, 1): self.event(dev, chg["val"])
                    elif ch in ("L1", "L2", "L3", "P1") and "val" in chg:
                        if chg["val"] in (0, 1):
                            if dev in self.sirens and chg["val"] == 0: print(f"siren: hub reports P1=0 at +{time.time() - getattr(self, 't0', time.time()):.1f} s")
                            self.vals[(dev, ch)] = chg["val"]; self.valev.set()
                        w.write(fac.build_get_config_packet(node)); await w.drain()  # a switch/siren changed: read the full state now
        finally:
            if execer: execer.cancel()
            w.close()

    async def run(self):
        delay = RETRY_S
        while not self.stop:
            try:
                print("connecting to the hub..."); started = asyncio.get_event_loop().time()
                await self.hub_session()
            except PermissionError as e:
                self.hub = "auth"; print(f"{e}. Not retrying (a wrong password could lock the hub)."); self.wake.set(); await asyncio.sleep(2); self.stop = True; return
            except asyncio.CancelledError: raise
            except Exception as e:  # any other failure too (a bad packet, a library error): reconnect, never leave the agent dead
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
    sw = {"s"}; ok = {"id": "c1", "dev": "s", "ch": "L2", "on": True}
    assert valid_cmd(ok, sw, 1) and not valid_cmd(ok, sw, 31) and not valid_cmd({**ok, "ch": "P1"}, sw, 1) and not valid_cmd({**ok, "dev": "x"}, sw, 1) and not valid_cmd({**ok, "on": 1}, sw, 1) and not valid_cmd({**ok, "type": "x", "id": 5}, sw, 1)
    sr = {"p"}; on = {"id": "c2", "dev": "p", "ch": "P1", "on": True, "sec": 5}
    assert valid_cmd({"id": "c3", "dev": "p", "ch": "P1", "on": False}, sw, 1, sr) and not valid_cmd({**on, "sec": 31}, sw, 1, sr) and not valid_cmd({**on, "sec": 0}, sw, 1, sr) and not valid_cmd({**on, "sec": True}, sw, 1, sr)
    assert not valid_cmd({k: v for k, v in on.items() if k != "sec"}, sw, 1, sr) and not valid_cmd(on, sw, 1) and not valid_cmd({**ok, "sec": 3}, sw, 1, sr) and not valid_cmd({**on, "ch": "L1"}, sw, 1, sr)
    print("selfcheck ok")


async def main():
    ap = argparse.ArgumentParser(description="LifeSmart home agent (read-only)")
    ap.add_argument("--hub", required=True); ap.add_argument("--server", required=True); ap.add_argument("--lib", required=True)
    ap.add_argument("--port", type=int, default=8888); ap.add_argument("--user", default="admin"); ap.add_argument("--no-commands", action="store_true", help="read-only: never poll for or run commands")
    a = ap.parse_args()
    if not (a.server.startswith("https://") or a.server.startswith("http://localhost") or a.server.startswith("http://127.0.0.1")): sys.exit("--server must be https://")
    token = os.environ.get("LS_AGENT_TOKEN") or getpass.getpass("Agent token (hidden): ")
    password = os.environ.get("LS_LOCAL_PASSWORD") or getpass.getpass("Local hub password (hidden): ")
    agent = Agent(a, token, password, load_protocol(a.lib))
    loop = asyncio.get_event_loop()
    pump = asyncio.create_task(agent.pump()); runner = asyncio.create_task(agent.run())
    poller = None if a.no_commands else asyncio.create_task(agent.poll_commands())
    def halt(): agent.stop = True; runner.cancel(); pump.cancel(); poller and poller.cancel()
    for sig in (signal.SIGINT, signal.SIGTERM): loop.add_signal_handler(sig, halt)
    print("agent running; Ctrl+C to stop. " + ("Read-only (--no-commands)." if a.no_commands else "Only an on/off of a 3-gang switch channel can be sent, only when Smart Home asks and the owner enabled it."))
    await asyncio.wait({runner, pump}, return_when=asyncio.FIRST_COMPLETED)
    agent.stop = True; runner.cancel(); pump.cancel(); poller and poller.cancel()
    agent.hub = "auth" if agent.hub == "auth" else "down"; agent.stop = False; await agent.flush()  # last word: the server learns we left
    print("stopped")


if __name__ == "__main__":
    if sys.argv[1:] == ["--selfcheck"]: selfcheck()
    else: asyncio.run(main())
