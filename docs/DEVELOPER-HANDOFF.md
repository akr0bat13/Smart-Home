# Developer / Designer handoff: what the app really does (21.12.2026, commit 2dae95f+)

Source of truth for screens that will be designed from real functionality. Backend API is stable; change it only when a design needs it. Everything below is implemented unless marked **planned**.

## 1. Modes and access
- **Demo**: per-visitor sandbox, fake devices, simulated actions, never sends real commands. **Live**: only real devices from the gateway; Live adds **no** permissions by itself.
- Auth: invite-only accounts, httpOnly session cookie. Roles owner / admin / family / guest / viewer plus per-user grants/denies and room/device scope (`packages/shared/src/access.ts`).
- Live command gate, in order: signed-in real user → Live mode → global lock (`LIVE_COMMANDS_LOCK`, stop-irrigation still works) → owner has not forbidden the function → user permission → device rules and confirmation. Verified functions are on by default; opt-in ones: washer.* , `irrigation.smart`, `irrigation.auto`.
- Permissions used by the UI: `irrigation.view/start/stop/duration/weather/analytics/schedule`, `irrigation.schedule.view/manage`, `irrigation.weather.view/manage`, `fridge.temperature`, `fridge.mode`, `washer.settings/stop/start/delay` (sensitive), `automations.view/execute/manage`, `integrations.manage` (owner screens). The snapshot returns `access.permissions` and `liveCommands` (enabled functions).

## 2. API endpoints (all JSON, `/api`)
| Area | Endpoint | Notes |
|---|---|---|
| Core | `GET /health`, `/meta`, `/snapshot` | snapshot = whole app state (see §3) |
| Realtime | `GET /stream` (SSE, Live only) | §6 |
| Live devices | `POST /live/devices/:id/commands` | body §4; 200 `{status:'confirmed'}`, 504 `{status:'timeout'|'failed'}`, 403 not allowed, 400 invalid/refused, 409 not live |
| Capabilities | `GET/PUT /live/capabilities[/:cap]` | owner; `{locked, all, enabled}` |
| Weather | `GET /live/weather` | `{available, current, hourly[], daily[], forecastAt}`; HA/Open-Meteo model, cached 10 min |
| Irrigation analytics | `GET /live/irrigation/history` (cycles), `/consumption` (per Bangkok day from counter) | §7 |
| Schedules | `GET/POST /live/irrigation/schedules`, `PATCH/DELETE …/:id`, `PUT /live/irrigation/automation-settings` | §5 |
| Automations (Live) | `GET /live/automations` | unified list + history |
| Demo | `PATCH /automations/:id`, `POST /automations/:id/run`, `/devices/:id/commands`, `/rooms…`, `/home/mode`, `/quick-actions/:id/run`, `/security/*`, `/demo/reset`, `/notifications/read` | Demo sandbox only |
| Mode/me | `POST /mode`, `GET/PUT /me/settings` | |
| Accounts | `/auth/*`, `/members…`, `/invitations…`, `GET /audit` (Activity Log) | |
| Integrations | `GET /integrations`, `PUT/DELETE /integrations/:id/credentials`, owner diagnostics `/integrations/homeassistant/entities`, `/integrations/tuya/diagnostics`, `/integrations/tuya/history-probe` | no secrets returned |

## 3. Data models
- **Snapshot**: `appMode, liveAvailable, serverTime, access{role,permissions,isDemoVisitor}, homeMode, rooms[], devices[], energy|null, weather|null, security|null, automations[] (Demo only), notifications[], events[], integrations[], liveCommands[], irrigationMaxMin`.
- **Device**: `id, name, manufacturer, model, deviceType (light|ac|washer|fridge|irrigation|camera|door_sensor), roomId, integrationId, availability (online|offline|not_connected), stateAccuracy (confirmed|assumed|unknown), connectionType, isDemo, lastSeen, syncedAt, stale, state{…per type}`.
- **Fridge state**: `fridgeTemp, freezerTemp` (measured) and `fridgeTarget, freezerTarget` (setpoints, ranges 2..8 / −24..−16) are different things; `mode` (Custom/Auto/Super Cool/Super Freeze) + `modeOptions`; `doorStatusRaw` raw code, meaning unconfirmed; `fault`, `defrost`.
- **Washer state**: `phase` (running|idle|paused|delayed|done), status text, door, fault, time left, current program/temp/spin/drying, `can{…}` option lists and which actions are valid; rules in `packages/shared/src/washer.ts`.
- **Irrigation state**: `zones[0].open (true|false|null=unknown)`, `batteryPct`, `countdownMin` (manual run duration), `leftMin`, `weatherDelay` (last set value, not an "active" flag), `weatherSwitch`, `scheduleEnabled` (= Tuya `switch_enabled`), `lastRunSec/lastRunLiters`, `totalLiters` (cumulative counter), `flowLpm`, `conflict` (HA and Tuya disagree → valve unknown, start blocked), `run{startedAt,totalMin}`.

## 4. Commands (Live)
`fridge_target{zone,value}`, `fridge_mode{value}`, `irrigation_start{minutes 1..IRRIGATION_MAX_MIN}`, `irrigation_stop`, `irrigation_duration{minutes}`, `irrigation_weather_mode{enabled}`, `irrigation_weather_delay{value 24h|48h|72h|cancel}`, `irrigation_smart{enabled}`, `washer_set{…}`, `washer_delay{…}`, `washer_action{pause|stop|start}`.
Rules: one command per device at a time; confirmed only when the device itself reports the new state; irrigation start = write `countdown_1` → read back → open valve → require countdown running, otherwise close again; stop confirmed only when Tuya and HA both say closed.

## 5. Automations model
Rule = **When → If → Do**. Implemented: trigger `time{days[1..7],time}` or `once{date,time}` (Asia/Bangkok); condition `weather{past{hours,mm}, forecast{hours,mm,probability}}`; action `irrigation_start{minutes}`. Fields: `id, kind, category, name, device, enabled, source, trigger, conditions[], action, next, last`. Result values: `done, skipped_recent_rain, skipped_forecast, skipped_device_offline, skipped_no_weather, skipped_busy, skipped_owner_off, skipped_unavailable (backend was down), skipped_no_permission, stopped_rain, error`. **Planned**: device/door/temperature triggers, climate/light actions, notifications, chains.
Rules of execution: one run per (schedule, planned time); late runs are never executed; new rules are saved off unless "save and enable"; disabled rules never run; authors lose rights → skipped, never deleted; scheduler runs on the server (depends on Railway, HA, internet); controller timer ends every cycle.

## 6. SSE (`GET /api/stream`)
Events: `sync` (first message) and `devices` (changes) with `{devices[], meta{syncedAt, fullSyncAt, error, socketUp}, events[]}`; heartbeat comment every 25 s; connection ends after 10 min (client reconnects). Permission-filtered per user. Fallback: snapshot polling.

## 7. History and analytics
- Cycle: `started_at, ended_at, duration_sec, liters (null=unknown, never 0), liters_quality (measured|reported|unknown), observation (full|partial), source (smart_home|schedule|unknown), user_id`.
- Water use per day from counter readings (`/consumption`): `days[{day, liters, coveredFrom, complete}], unattributed[{from,to,liters}], resets, firstAt, latest{at,total}`. Counter total, per-period use and per-cycle volume are three different numbers and must never be merged.
- Automation journal: planned time, executed time, result, detail, device, source, linked cycle.

## 8. UI states
- **Loading**: query pending. **Error**: API error → localized message; page crash → `PageBoundary` message. **Offline/stale**: top banner with last sync time; devices carry `stale`/`availability`; cached snapshot shown. **Pending**: after a command show "Ожидаем подтверждения" until the device confirms or times out (never optimistic). **Unknown**: valve/state null → "unknown", actions blocked with a reason.
- Disabled controls must show a reason (permission, owner off, device state, offline).

## 9. Existing components
`shared/ui`: Card, PageHeader, Toggle, **ToggleRow** (label + hint), Segmented, Stepper, **NumberField** (− value unit +, full width), Pill, Progress, Stat, NoAccess, PageBoundary. Widgets: IrrigationSchedule (RuleForm, WeatherRules, AutoRunNotice), WasherPanel, PermissionEditor, charts. Pages: Home, Rooms, Climate, Energy, Garden, Appliances, Security, Automations (Demo + LiveAutomations), Settings (+ account: profile, members, roles, sessions, invitations, integrations, activity). Tokens: CSS variables in `app/styles.css` (surface, line, ink, muted, accent, good, bad…), light/dark/system, RU/EN dictionary with tests.

## 10. Device limits
- **Irrigation (Tuya ggq)**: max run 240 min on device, app limit `IRRIGATION_MAX_MIN` (60); timer on the controller ends every cycle even offline; counter in litres (scale 3); native schedule `normal_timer` not decoded and not written; delay active-state not reported.
- **Fridge (Xiaomi MRS64HMPATH)**: setpoints only inside reported ranges; door code unconfirmed.
- **Washer (Xiaomi WD105MJA10TH)**: remote control must be armed on the panel (Steam + High Temp); no Power On; start/delay stay opt-in and unapproved; Off vs Standby differ.
- **Weather**: model forecast (Open-Meteo via HA), not a gauge; location is HA's.
- **Not connected yet**: ACs (Daikin, TCL), LifeSmart lights/sensors/siren/cameras, SolarCloud. Their UI must be shown as "not connected", never as fake controls.
