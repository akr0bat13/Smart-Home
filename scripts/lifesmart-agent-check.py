#!/usr/bin/env python3
"""Self-check for lifesmart-agent.py with a fake hub and a fake backend (no real hub, no network). Run:
  python3 scripts/lifesmart-agent-check.py <path to custom_components/lifesmart of the library clone>
"""
import asyncio, importlib.util, json, os, sys, threading, unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from types import SimpleNamespace

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
spec = importlib.util.spec_from_file_location("agent", os.path.join(HERE, "lifesmart-agent.py"))
agent = importlib.util.module_from_spec(spec); spec.loader.exec_module(agent)
LIB = sys.argv.pop(1) if len(sys.argv) > 1 else os.environ.get("LS_LIB", "")
P = agent.load_protocol(LIB)
from lifesmart_hub import channels  # noqa: E402

EPS = {
    "d1": {"name": "1CUBE Door/Window Sensor", "cls": "SL_SC_BG_V1", "_chd": {"m": {"_chd": {"G": {"val": 1, "type": 1}, "V": {"rv": 3.08}}}}},
    "d2": {"name": "2CUBE Door/Window Sensor", "cls": "SL_SC_BG_V1", "_chd": {"m": {"_chd": {"G": {"val": 0, "type": 0}, "V": {"rv": 2.94}}}}},
    "d3": {"name": "siren!!", "cls": "SL_SW_MJ1_V1", "_chd": {"m": {"_chd": {"P1": {"val": 0, "type": 128}}}}},
    "d4": {"name": "weird", "cls": "SL_SC_BG_V1", "_chd": {"m": {"_chd": {"G": {"val": 7, "type": 7}}}}},
}


class FakeHub:
    """Speaks just enough of the hub protocol. Records every act the agent sends."""
    def __init__(self, password="s3cret"):
        self.proto, self.password, self.acts, self.push, self.writers = P.LifeSmartProtocol(), password, [], asyncio.Queue(), []
        self.logins = 0

    async def handle(self, r, w):
        buf, stage = b"", "login"
        self.writers.append(w)
        async def pusher():
            while True:
                data = await self.push.get()
                if data is None: w.close(); return
                w.write(data); await w.drain()
        pt = asyncio.create_task(pusher())
        try:
            while True:
                chunk = await r.read(65536)
                if not chunk: break
                buf += chunk
                while buf:
                    try: buf, msg = self.proto.decode(buf)
                    except EOFError: break
                    body = msg[1]
                    self.acts.append(body.get("act") or ("login" if "args" in body and "pwd" in str(body) else "?"))
                    if stage == "login":
                        self.logins += 1
                        ok = self.password in json.dumps(body, default=str)
                        w.write(self.proto.encode([{"_sel": 1}, {"ret": {4: {"base": {1: "NODE"}, "agt": {1: "AGT"}}}} if ok else {"err": "bad"}]))
                        stage = "loaded" if ok else "closed"
                        if not ok: w.close(); return
                    else:
                        w.write(self.proto.encode([{"_sel": 1}, {"ret": {1: {"eps": EPS}}}]))
                    await w.drain()
        finally:
            pt.cancel()

    def schg(self, devid, chg, idx="G"):
        return self.proto.encode([{"_sel": 1}, {"_schg": {f"AGT/me/ep/{devid}/m/{idx}": {"chg": chg}}}])


class FakeBackend:
    def __init__(self):
        self.posts, self.fail_next_events, self.status = [], 0, 200
        outer = self
        class H(BaseHTTPRequestHandler):
            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["content-length"])))
                code = outer.status
                if body.get("events") and outer.fail_next_events > 0:
                    outer.fail_next_events -= 1; code = 500
                outer.posts.append((body, code, self.headers.get("authorization")))
                self.send_response(code); self.send_header("content-type", "application/json"); self.end_headers(); self.wfile.write(b"{}")
            def log_message(self, *a): pass
        self.srv = HTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.srv.server_port}"
    def snaps(self): return [b for b, c, _ in self.posts if "snapshot" in b and c == 200]
    def events(self): return [e for b, c, _ in self.posts if c == 200 for e in b.get("events", [])]


async def until(cond, secs=8):
    end = asyncio.get_event_loop().time() + secs
    while asyncio.get_event_loop().time() < end:
        if cond(): return True
        await asyncio.sleep(0.05)
    return False


async def run_agent(hub_port, backend, password="s3cret"):
    agent.HEARTBEAT_S, agent.RETRY_S = 0.5, 0.3
    a = SimpleNamespace(hub="127.0.0.1", port=hub_port, user="admin", server=backend.url)
    ag = agent.Agent(a, "lsa_testtoken", password, P)
    return ag, [asyncio.create_task(ag.run()), asyncio.create_task(ag.pump())]


async def stop(ag, tasks):
    ag.stop = True
    for t in tasks: t.cancel()
    await asyncio.gather(*tasks, return_exceptions=True)


class Helpers(unittest.TestCase):
    def test_snapshot_keeps_only_door_sensors_and_unknown_stays_unknown(self):
        s = agent.snapshot_of(EPS)
        self.assertEqual(set(s), {"d1", "d2", "d4"})
        self.assertEqual((s["d1"]["g"], s["d2"]["g"], s["d4"]["g"]), (1, 0, None))
        self.assertEqual(s["d2"]["volts"], 2.94)

    def test_missed_event_is_noticed_by_comparing_states(self):
        old = {"d1": {"g": 1}}
        self.assertFalse(agent.changed_states(old, {"d1": {"g": 1}}))
        self.assertTrue(agent.changed_states(old, {"d1": {"g": 0}}))
        self.assertTrue(agent.changed_states(old, {}))


class Flow(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.hub, self.be = FakeHub(), FakeBackend()
        self.srv = await asyncio.start_server(self.hub.handle, "127.0.0.1", 0)
        self.port = self.srv.sockets[0].getsockname()[1]

    async def asyncTearDown(self):
        self.srv.close()

    async def test_snapshot_first_then_only_real_changes_and_read_only(self):
        ag, tasks = await run_agent(self.port, self.be)
        self.assertTrue(await until(lambda: self.be.snaps()))
        self.assertEqual({d["id"] for d in self.be.snaps()[0]["snapshot"]}, {"d1", "d2", "d4"})
        self.hub.push.put_nowait(self.hub.schg("d1", {"ts": -99}))                        # timestamp only: not a change
        self.hub.push.put_nowait(self.hub.schg("d1", {"val": 0, "type": 0, "ts": -100}))  # opened
        self.hub.push.put_nowait(self.hub.schg("d1", {"val": 1, "type": 1, "ts": 101}))   # closed
        self.assertTrue(await until(lambda: len(self.be.events()) >= 2))
        ev = self.be.events()
        self.assertEqual([(e["id"], e["val"]) for e in ev], [("d1", 0), ("d1", 1)])
        self.assertEqual([e["seq"] for e in ev], [1, 2])
        self.assertEqual(set(self.hub.acts), {"Login", "91"}, f"agent sent something besides login/getconfig: {self.hub.acts}")
        self.assertTrue(all(auth == "Bearer lsa_testtoken" for _, _, auth in self.be.posts))
        await stop(ag, tasks)

    async def test_failed_upload_is_resent_with_the_same_numbers(self):
        ag, tasks = await run_agent(self.port, self.be)
        self.assertTrue(await until(lambda: self.be.snaps()))
        self.be.fail_next_events = 2
        self.hub.push.put_nowait(self.hub.schg("d2", {"val": 1, "type": 1}))
        self.assertTrue(await until(lambda: self.be.events()))
        tries = [tuple(e["seq"] for e in b["events"]) for b, _, _ in self.be.posts if b.get("events")]
        self.assertGreaterEqual(len(tries), 3)
        self.assertEqual(set(tries), {(1,)}, "every retry must carry the identical event numbers")
        await stop(ag, tasks)

    async def test_reconnect_sends_a_fresh_full_snapshot(self):
        ag, tasks = await run_agent(self.port, self.be)
        self.assertTrue(await until(lambda: len(self.be.snaps()) == 1))
        self.hub.push.put_nowait(None)  # the hub drops the connection
        self.assertTrue(await until(lambda: len(self.be.snaps()) == 2, 10))
        await stop(ag, tasks)

    async def test_wrong_password_is_tried_once_and_reported(self):
        ag, tasks = await run_agent(self.port, self.be, password="wrong")
        self.assertTrue(await until(lambda: ag.stop, 6))
        self.assertEqual(self.hub.logins, 1)
        self.assertEqual(self.be.posts[-1][0]["hub"], "auth")
        await stop(ag, tasks)

    async def test_rejected_token_stops_the_agent(self):
        self.be.status = 401
        ag, tasks = await run_agent(self.port, self.be)
        self.assertTrue(await until(lambda: ag.stop, 6))
        await stop(ag, tasks)


if __name__ == "__main__":
    unittest.main(verbosity=2)
