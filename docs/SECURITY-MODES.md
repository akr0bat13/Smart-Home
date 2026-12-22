# Security modes: logic and automatic-siren review (22.12.2026)

## Logic
- Mode (home / away / night), rules, temporary exclusions and the alarm incident live in PostgreSQL (`security_settings`); events in `security_events`, read marks per user in `security_reads`.
- Arming asks first: open, offline, stale or unknown controlled sensors and a down agent are listed. The owner may cancel, re-check, **leave the open ones out for this arming period** or arm with limited protection (journaled). Unavailable sensors are never excluded silently.
- A temporarily excluded sensor returns under guard on a confirmed "closed"; its next opening is an alarm. Exclusions end with the arming period; saved sensor lists never change.
- One incident per arming (`alarm_at`). Later openings are separate journal entries (`additional_open`, rate-limited to 20 per 10 min), never a second incident, never another siren start.
- An open event is an alarm trigger only if it is a real event (not a snapshot), fresh (< 60 s) and after the exit delay. Snapshots after a reconnect create `reconnect_open` entries only.
- A pending entry delay lives in memory; a restart cancels it and the journal says so (`entry_cancelled`); a restart never raises an alarm or touches the siren.

## Automatic siren: review (stays locked)
| Question | Answer |
|---|---|
| Independent limit on sounding time? | Designed: the relay's own timed press (`0x89`, 1-10 s) plus the agent's own OFF at N+2 s. **Not proven on this MJ1 hardware**: the owner confirmed manual sounding works, not that the relay releases by itself after the agent dies. |
| MacBook off / agent stopped | A queued command is never delivered (agent offline); a sounding already started depends on the relay's timer (unproven). No siren at all if the agent is down: the alarm is still journaled and shown. |
| Internet lost | Same as agent stopped for new commands; a running sounding ends by the relay timer (unproven) or the agent's OFF (the agent runs locally, so this part works without internet). |
| Backend restart | Nothing is remembered as "sounding" on the server; commands live 30 s and are not replayed after a reconnect. Entry delays are cancelled. |
Decision: the server refuses `sirenAuto: true`; alarms record "auto siren off". Unlock needs the owner's physical test: short impulse, then stop the agent / cut the network and measure the real sounding time.

## Automatic siren (built, LOCKED until the owner confirms the relay timer)

Offered durations: 5, 10, 15, 30 s (default 5), separately for Away and Night. Never in Home. Default OFF.
Two server switches that only the owner sets (Railway variables), so no code change is needed between test stages:
- `SIREN_CONFIRMED_S` (default 5): the longest duration confirmed by a physical test. Longer options are shown as "not tested" and rejected by the server (also for the manual button).
- `SIREN_AUTO_UNLOCKED=1`: lifts the lock on the automatic siren. Set it only after test B passed (agent stopped, siren still ends by itself).

Why: the siren is started with the relay's own timed press (`0x89`, value in tenths of a second, 30 s = 300). The LifeSmart spec for SL_SW_MJ1 documents only plain on/off on P1; the timed press comes from the integration library, which sets no maximum. Whether the relay (not the hub) counts the time is not documented, so it is proven physically: the agent logs `hub reports P1=0 at +N s` and `agent sends its own OFF at +N+2 s`; if the hub reports 0 before the agent's OFF (or with the agent stopped), the timer is independent.
Loss of backend: the agent gets no new commands. Loss of hub: only the relay's own timer matters. The agent's OFF at N+2 s is a second safety net, not the only one.

Rules: one start per incident; switching guard off / "clear alarm" sends a stop; commands expire in 30 s and are bound to the agent session; the stop is always allowed; alarm and notification do not depend on the siren (journal states the reason: `unavailable_*`).
