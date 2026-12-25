# LifeSmart local mode (home agent)

Door sensors of the LifeSmart hub (LS082WH) reach Smart Home through a small **read-only agent** that runs on a computer at home
(MacBook now, home server later). The hub password never leaves that computer.

```
LifeSmart hub  --TCP 8888 (LAN)-->  agent (scripts/lifesmart-agent.py)  --HTTPS out-->  POST /api/agent/lifesmart  -->  PostgreSQL
```

No inbound ports, no router/MikroTik change, no new Railway service.

## Rules the code enforces

| Rule | Where |
|---|---|
| Agent token is separate, stored only as SHA-256, replaceable/revocable, opens only `/api/agent/lifesmart` | `live/lifesmart-routes.ts`, `agent_tokens` |
| Hub password stays on the agent computer (env / hidden prompt; never written or sent) | `scripts/lifesmart-agent.py` |
| Read-only: the agent only sends login and get-config packets to the hub (test fails if anything else appears) | `scripts/lifesmart-agent-check.py` |
| Full snapshot at start, after reconnect, on a detected mismatch and every 6 h; otherwise only changes | agent |
| Heartbeat every 60 s; 150 s of silence = agent offline | `live/lifesmart-store.ts` |
| Events carry `session:seq`; a retry is dropped, never replayed over newer state | ingest route |
| Last known state is kept when the agent is gone, shown as offline / «last state», never as confirmed | `toDevice` |
| «Last change» (event time) and «last sync» (agent contact) are shown separately | sensor panel |
| Hub reachable does not mean every sensor confirmed (note in the panel) | UI |
| Body limit 64 KiB, 30 requests/min, strict zod schema, `at` in the future is replaced by server time | ingest route |
| History: only real open/close changes, 90 days, pruned by the first ingest of each day (no extra service) | `sensor_events` |

## Run it on the MacBook

```bash
scripts/lifesmart-agent.sh setup     # once: pinned library clone, hub IP, server URL
scripts/lifesmart-agent.sh start     # asks local hub password and agent token (hidden); keeps the Mac awake
scripts/lifesmart-agent.sh status | logs | stop
```

The token is created by the owner in **Settings → Integrations → LifeSmart** (shown once; «Replace» revokes the old one, «Revoke» stops the agent).
A wrong hub password is tried once (exit, status «hub rejected the password»); a revoked token stops the agent.
Moving to a home server: copy the script and run the same commands there.

## Measured locally (fake hub, real backend)

* Agent: 16–24 MB RSS (including the fake hub in the same process), ~0.16 s CPU in 135 s.
* Requests: heartbeat 1/min (≈1,440/day) + one per burst of door changes + one snapshot per start/reconnect/6 h; ~160 B per request.
* DB: 9,000 history rows (100 changes/day × 90 days) ≈ 3 MB incl. index; real use is far lower.
* Railway RAM/CPU/cost deltas must be read from the existing 24 h / 72 h / 7 d monitoring after deploy.

## Checks

`apps/api/src/live/lifesmart-routes.test.ts`, `integrations/lifesmart-local*.test.ts` (reducer, real logs);
`python3 scripts/lifesmart-agent-check.py <lib>/custom_components/lifesmart` (fake hub + fake backend);
`BASE_URL=… node scripts/lifesmart-check.mjs` (UI on mock data, light/dark, 360–1440 px, offline/never/auth states, token shown once).

## Not confirmed yet

Which sensor is which door (owner to confirm), switch channels L1–L3 (not read yet), SPOT Mini and siren (inventory only; no commands), percent battery (only volts), cameras.

## First start (development)

The token needs **no Railway variable**: it is created in the app, stored in the database only as a SHA-256 hash, and lives on the agent computer.

1. Create the token: app → Settings → Integrations → LifeSmart → «Создать токен» (owner only). It is shown once: copy it.
2. On the MacBook (the checkout lives outside `~/GitHub`):
   ```bash
   git clone -b feature/lifesmart-local https://github.com/akr0bat13/Smart-Home.git ~/.smart-home-agent/src
   ~/.smart-home-agent/src/scripts/lifesmart-agent.sh setup   # hub 192.168.1.107, server https://app-development-092f6850.up.railway.app
   ~/.smart-home-agent/src/scripts/lifesmart-agent.sh start   # hidden prompts: local hub password, then the token
   ~/.smart-home-agent/src/scripts/lifesmart-agent.sh status
   ~/.smart-home-agent/src/scripts/lifesmart-agent.sh logs    # Ctrl+C leaves the agent running
   ~/.smart-home-agent/src/scripts/lifesmart-agent.sh stop
   ```
   Restart = `stop`, then `start` (secrets are asked again; nothing is stored on disk). Use `PYTHON=~/.local/bin/python3.12` before the command if the system Python misbehaves.
3. Check authorization: the log shows `hub login OK` and `snapshot sent`; the app shows the agent online. A wrong or revoked token logs `agent token rejected` and the agent stops.
4. Revoke: Settings → Integrations → LifeSmart → revoke (or replace) the token: the old token stops working immediately.

## Physical test (Android, no commands to devices)

1. Start the agent. 2. Open Smart Home on Android → Security: 8 door sensors appear. 3. Open the front door: state «Открыта», last change updates, history gets a row. 4. Close it: «Закрыта» + row. 5. Same with the second door / the room window.
6. `stop` the agent; within ~3 min the sensors show offline with the last known state (never «all closed»), Settings shows the agent offline.
7. `start` again: a fresh snapshot arrives, states are current again. Do not touch the switch, siren or SPOT Mini.

## Running by itself (no manual start/stop)

The agent has to run in the home network (it talks to the hub over the LAN), so it cannot live on the server. What the server cannot do is start a dead process; what the agent now does is never end on its own: any network, hub or library error is a reason to reconnect (waits 10 s, doubling up to 5 min). Only a rejected token (401) or a wrong hub password stops it, on purpose.

To start it at login and have macOS restart it after any exit:

    scripts/lifesmart-agent.sh setup            # once, if not done yet
    scripts/lifesmart-agent.sh service-install  # asks the two secrets (hidden), stores them in the macOS Keychain, installs a LaunchAgent
    scripts/lifesmart-agent.sh service-uninstall

Nothing is typed by hand after that. The Mac must stay awake (the service runs under `caffeinate`) and logged in; a closed lid or a Mac asleep stops the agent until it wakes. Log: `~/.smart-home-agent/agent.log`.
