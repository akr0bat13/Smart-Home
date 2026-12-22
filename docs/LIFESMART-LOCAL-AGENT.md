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
