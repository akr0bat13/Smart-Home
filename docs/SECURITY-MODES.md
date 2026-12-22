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

## Automatic siren (unlocked 22.12.2026)

Unlocked after the owner's physical test: a 5 s sounding ended by itself after 5 s and the stop button silenced it at once.
- Per mode (Away, Night): switch `sirenAuto` (default OFF) and `sirenSeconds` 1–5 (server rejects more: only the tested time is allowed). Never in Home.
- Goes through the same checks as a tap: global lock, owner switch "lifesmart.siren", siren online. If any fails, the alarm and notification stay and the alarm card/journal say why (`unavailable_*`).
- One start per incident. Switching the guard off or "clear alarm" sends a stop.
- Command TTL 30 s, bound to the agent session: a command that was not taken is never played after a reconnect.
- Open check: the independent relay timer with the agent *stopped* (test B) is confirmed by the owner only indirectly; the first automatic physical run needs the owner's separate approval.
