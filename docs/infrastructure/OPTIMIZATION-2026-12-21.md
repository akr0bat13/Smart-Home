# Optimization before merging PR #1 (21.12.2026)

Follows [COST-AUDIT-2026-12-21.md](COST-AUDIT-2026-12-21.md). Everything here is either measured (stated with its source) or marked *estimate*. No Railway limit was raised, no service or volume was deleted, no other project was changed except the one agreed step for Boomerang.

## 1. Measurements taken today (baseline)

| What | Value | Source |
|---|---|---|
| Home Assistant version | 2026.12.3 | app log "ha inventory" |
| HA loaded components | **184** (135 top level) | same |
| HA entities | **115** (64 sensors, 10 numbers, 9 switches, 9 buttons, 7 selects, 5 events, 2 binary sensors, 1 valve, 1 weather, others) | same |
| HA memory (Railway, container) | 910 MB at +6 h, 955 MB since +20 h, limit about 954 MB | Railway metrics |
| HA CPU | about 0.002 core | Railway metrics |
| Backend RSS one minute after start | **103 MB** (heap used 22 MB, external 4 MB) | app log "runtime" |
| Backend memory as Railway shows it | 278 MB | Railway metrics |
| Postgres memory / data | 47 MB / 9 MB database, 185 MB volume | Railway database audit |
| Postgres connections | 1 now, max 100; app pool open 0 (idle connections close by themselves) | database audit, app log |

Conclusions:
- Railway's memory metric is **not** process RSS. The backend shows 278 MB but its process is about 103 MB, so a large part of what is billed is file cache and similar. Do not read "uses all available memory" as a leak. HA is pinned at its limit for the same reason; whether its RSS is closer to 500 MB cannot be seen from outside.
- The pg pool setting (10) does not matter: the pool holds no idle connection. It will be lowered to 4 only as a safeguard against a connection burst, not for memory.
- Postgres at 47 MB is already minimal.

## 2. Home Assistant

### 2.1 Local test bench (this sandbox, not Railway, no cost)
HA 2026.12.3 in a Python 3.14 virtual environment, the Xiaomi Home 0.5.0 component present, **no accounts or devices configured**. RSS of the `hass` process after 5 minutes of idling:

| Configuration | RSS |
|---|---|
| `default_config` (what production runs) | **332 MB** |
| Gateway-only profile with recorder (1 day) | **246 MB** (-86 MB, -26%) |
| Same without recorder | 235 MB (-11 MB more) |

So the unneeded default components cost about 86 MB of RSS; the recorder is only 11 MB, so it stays (HA keeps one day, our own history is in PostgreSQL). The bench does not include the Xiaomi (MQTT, numpy) and Tuya runtime, so production will be higher than 246 MB; it proves the saving, not the final number. The 400-550 MB target is judged by Railway's metric after the change (see section 7).

### 2.2 Dependencies checked (from the manifests, not from names)
- Xiaomi Home 0.5.0: http, persistent_notification, ffmpeg, zeroconf (plus Python packages construct, paho-mqtt, numpy, cryptography, psutil).
- Tuya (core): ffmpeg.
- Open-Meteo (core): zone.
- `default_config` pulls 21 components (assist_pipeline, bluetooth, cloud, conversation, energy, history, logbook, mobile_app, stream, zeroconf and others).
- Our app uses only: WebSocket `subscribe_events` (state_changed), `get_states`, REST `/api/states`, `/api/services/*` (including `weather.get_forecasts`, which is no longer needed after the Open-Meteo move) and `/api/config`.
- Integrations load their own dependencies automatically, so the profile lists only the base: homeassistant, api, websocket_api, frontend (admin UI, OAuth, integration setup), config, auth, onboarding, persistent_notification, zone, ffmpeg, zeroconf, backup, system_health, http (with the proxy settings), recorder (1 day), logger (warning).
- Left out: bluetooth, usb, dhcp, ssdp, cloud, assist/voice (conversation, stt, tts, wake_word), mobile_app, my, energy, history, logbook, media_source, stream, go2rtc, analytics, homeassistant_alerts, radio_browser, shopping_list.

### 2.3 Switch mechanism (implemented, not yet applied)
`infra/homeassistant/start.sh` installs the file `configuration.<profile>.yaml` chosen by the Railway variable `HA_CONFIG_PROFILE` (`default` = today, `minimal`). The previous file is kept as `configuration.yaml.prev`. **Rollback = set the variable to `default` and redeploy** (about 1 minute). Integrations, tokens and the Xiaomi OAuth data live in `/config/.storage` and are not touched by the switch.

| Step | Change | Expected saving | Effect on functions | Risk | Test | Rollback |
|---|---|---|---|---|---|---|
| 0 | HA backup downloaded by the owner | none | none | none | file opens, size > 0 | n/a |
| 1 | `HA_CONFIG_PROFILE=minimal` | about 86 MB RSS in the bench (estimate for production: 60-120 MB) | no Bluetooth/voice/mobile app/Energy/History/Logbook (unused) | a hidden dependency of Xiaomi or Tuya; frontend page missing a card | all checks below | variable back to `default` |
| 2 | Recorder tightening (already 1 day, 60 s commit) | 10 MB | no HA history | none | state_changed still flows | edit profile |
| 3 | Remove HA Open-Meteo entry | 5-15 MB (estimate) | HA weather card only | none for our app after the move | schedules still decide with the new provider | add the entry again (zone-based, 1 minute) |
| 4 | Tuya out of HA | later, section 4 | none after Tuya-only mode is proven | high, irrigation safety | parallel logging first | keep Tuya in HA |

Checks after each step (no physical command is sent): fridge and washer online with fresh timestamps; Tuya irrigation card online; `state_changed` events reaching the hub (SSE `sync`/`devices` on the app, `ha inventory` log); REST `/api/states` and `/api/config` answer; HA restart returns to the same state without re-login; the owner's HA login and the long-lived token still work.

**Not applied until the owner has downloaded the HA backup** (section 3).

## 3. Backups (Railway volume backups are Pro-only: confirmed by the Railway tool, "Manual backups and backup schedules are only available for Pro workspaces")

| Data | How | Who | Where it is kept |
|---|---|---|---|
| Smart Home PostgreSQL (users, roles, schedules, history, settings, weather hours, house location) | Settings, "Database backup": the server encrypts every table with a passphrase typed by the owner (AES-256-GCM, scrypt) and the browser saves `smart-home-DATE.shbak` | owner | his Mac or his own cloud drive, **never GitHub**; passphrase stored separately |
| Provider credentials (Tuya, LifeSmart) | inside the database export, still encrypted with `ENCRYPTION_KEY`; the **ENCRYPTION_KEY value must be stored by the owner separately**, otherwise they cannot be read after a restore | owner | password manager |
| Home Assistant (/config: integrations, Xiaomi and Tuya tokens, users, long-lived tokens) | HA, Settings, System, Backups, create with encryption password, download | owner (needs the public HA address, which still exists) | same as above |
| Railway variables | not exported; a written list of variable **names** is in `docs/DEVELOPER-HANDOFF.md`/this folder, values stay in Railway and the owner's password manager | owner | |

Restore, database: after a wipe the app starts with empty tables and a free `BOOTSTRAP_TOKEN` setup. `POST /api/admin/restore` with `{ setupToken: BOOTSTRAP_TOKEN, passphrase, file: <base64 of the .shbak> }` restores every table, but only while the database has no users. A wrong passphrase or a damaged file is refused and changes nothing (tested). `ENCRYPTION_KEY` must be set to the same value as before.
Restore, HA: create the service again from the same Dockerfile and volume, open HA, Settings, System, Backups, upload the file, restore; then check the entities in the Smart Home app. Recovery with no backup takes about 30 minutes of re-login (Xiaomi OAuth, Tuya QR), listed in `HOME-ASSISTANT-PERMANENT.md`.
Cost of backups: none (files on the owner's side). Needs the owner: yes, to click the two download buttons.

## 4. Tuya: what comes from where

| Data / action | Source today | Through HA? |
|---|---|---|
| Start, stop, duration (`countdown_1`, `switch_1`), weather mode/delay, smart irrigation switch | **Tuya OpenAPI** (written, read back, confirmed by the device's own new value) | no |
| Timer left, flow, water total, battery, schedules, last-run values | Tuya OpenAPI polling (15 s while watering, 10 min otherwise) | no |
| Device card exists, online/offline, valve open/closed | **HA** valve entity (the card is built from it) | **yes** |
| "Valve state is known" check before a start (HA and Tuya must agree, otherwise a start is refused) | HA valve **and** Tuya `switch_1` | yes, as a second channel |
| Cycle detection and history | valve open if **either** HA or Tuya says open; ends only when both closed and counters are stable | yes, as a second channel |

Findings:
- All commands and the controller's own timer safeguard are already Tuya-direct. HA contributes the card, availability and a **second, independent-looking** state signal. It is not physically independent: HA's Tuya integration also reads the Tuya cloud, so it protects against polling delay and one API failing, not against a wrong device report.
- Closing is confirmed only when the state shows closed and the countdown is zero; a successful API answer is never treated as proof (unchanged).
- Making Tuya independent needs three things: (1) build the card from Tuya device info (online flag, `switch_1`, battery) when HA has no entity; (2) replace the "HA agrees" check with a Tuya-only rule (two consecutive reads of `switch_1` plus `countdown_left`); (3) keep recording disagreements.
- **Plan, nothing changed yet:** phase A (next, small): add a counter of HA-vs-Tuya disagreements to the runtime log, so a week of real data shows whether HA ever adds information. Phase B: `IRRIGATION_SOURCE=tuya` flag with the card built from Tuya only, tested with the existing unit tests plus new ones for "Tuya offline" and "stale". Phase C, only with the owner's approval and after phase B ran in parallel without disagreements: remove Tuya from HA (saves its memory, estimate 20-40 MB). Tuya stays in HA until then, as the owner required.

## 5. Weather (done, in PR #1)
- Open-Meteo is called by the backend (`api.open-meteo.com/v1/forecast`), hourly precipitation, probability, temperature, weather code, daily summary, 72 past hours and 48 future hours in one request. Terms checked (open-meteo.com/en/terms): free for non-commercial use including personal home automation, under 10,000 calls a day, CC-BY 4.0 data. Our use: at most 4 calls an hour per home (15-minute cache, shared by every user and screen, 2-minute pause after a failure), about 100 a day.
- Hour semantics fixed: Open-Meteo stamps precipitation with the **end** of the hour; we store the start, so "rain in the last X hours" sums the right hours (tested with a 2.5 mm hour).
- Units are requested explicitly (mm, °C, km/h, Unix time) and an answer in other units is refused. Time zone comes from the house location.
- Stale or failed data keeps its old timestamp, so the existing freshness rule makes weather-dependent schedules skip with "no weather" (tested). Past rain is also stored in PostgreSQL (`weather_hours`) as before.
- Model data is labelled "forecast model, not a measurement at the house" in the UI and the API (`source: open-meteo-model`); it is never mixed with measurements from sensors.
- House location (Settings, "Расположение дома"): name, latitude, longitude, time zone; seeing needs `irrigation.weather.view`, changing needs `irrigation.weather.manage` (owner has both); saving requires that the provider answers for those coordinates; the change is written to the audit log. On first use, if nothing is saved, the coordinates are copied **once** from Home Assistant's own settings (flagged "taken from HA, check it"), except HA's factory placeholder, which is never used. If neither exists, weather is "not available" and rules that need weather skip; no city centre is substituted. The migration reads HA's home position, which may not be the position of the Open-Meteo entry the owner had chosen: **the owner should open Settings once and confirm the coordinates**.
- Note: schedule times and "today" still use Asia/Bangkok as before; the house time zone field only affects the daily forecast boundaries.
- Existing schedules, duplicate protection (unique schedule + planned time) and restart recovery are unchanged; the scheduler no longer needs HA for weather (HA is still used for the valve state until section 4 is done).

## 6. Backend and PostgreSQL
- Added a runtime log every 5 minutes: RSS, heap, external memory, buffers, open SSE streams, pool total/idle/waiting; and an HA inventory every 6 hours. Nothing private is logged.
- RSS 103 MB; no sign of growth yet (needs 12-72 h of samples). Timers: scheduler 30 s, hub heartbeat 15 s, Tuya poll 15 s/10 min, SSE heartbeat 25 s per stream (10-minute stream lifetime), demo sandbox tick 5 s. All are cheap; none needs changing.
- WebSocket: one connection to HA; SSE: one per open screen, removed on close (counter in the log will show leaks).
- Pool: no change in memory terms; lowering `max` from 10 to 4 is a safeguard only and will be done after the 24-hour samples show the peak (`pool.total`).
- No Node heap limit and no 256 MB container limit will be set without measurements under load, as required. Railway's 278 MB figure is not RSS.
- Indexes and growth: no missing index reported by Postgres; two small unused indexes (`sessions_user_idx`, `audit_log_home_idx`, 32 KB total) are not worth touching. Growth is a few rows a day; retention is not needed yet.

## 7. Other Railway projects (recommendations only; nothing changed except as noted)

**Boomerang** (`web`, branch `claude/project-thread-57vyf3` of akr0bat13/Boomerang):
- It is a Next.js 16 / React 19 site (car catalogue, mock data in `entities/car/api/getCars.ts`) with **one server route**, `src/app/api/booking/route.ts`, which sends booking requests to a Telegram bot using the variables `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`. So it is **not purely static**: the booking form needs a server function.
- Done on your instruction ("остановить сейчас"): I have no tool that stops a deployment, so I switched on **app sleeping** and redeployed. The service now uses no memory while idle (metrics show 142 MB before, 66 MB for one start, then none) and wakes on the first visit (a few seconds delay). Nothing was deleted; the domain and variables are intact. To undo: Railway, service web, Settings, turn off "Serverless". To really stop it, remove the deployment in the dashboard (Deployments, three dots, Remove).
- Free hosting plan if you want to leave Railway: static export (`output: 'export'`) plus the booking route as one small serverless function (Cloudflare Pages Functions or Netlify Functions; Vercel Hobby is non-commercial only and a rental catalogue may be commercial). Move the two Telegram variables to that host, point the domain's DNS to it, deploy from GitHub. Work: about half a day, estimated saving $1.3 a month at today's usage, and about $0 now that it sleeps. Not started.

**Carefree-motivation:** nothing is running (no memory in the metrics), only a 146 MB Postgres volume (about $0.02 a month). Nothing to turn off.

**Investments** (not touched): staging runs trading-view (132 MB, $1.2), analytics-bot (57 MB), analytics-trader (50 MB, started recently), and two Postgres (84 MB and 56 MB); production runs only one Postgres (53 MB); wallet-api and wallet-web are not running. About $3.5/month for staging. Questions only the owner can answer: is the second Postgres (Postgres-360V) used by a live service, do the staging bots place real orders or only read data, and which staging services must run around the clock. Suggested: switch staging services to app sleeping, or stop the staging environment when not testing (about -$3), and decide on the duplicate Postgres after checking which service connects to it.

**Polyroots:** telegram-bot 188 MB ($1.75) is the largest; its RSS is not known and Railway's metric includes cache, so a real saving is unproven. Obvious wins: none found without reading its code; not touched.

## 8. Cost control: what to measure and when
The table is filled from real data after the change (HA RAM, HA CPU, backend RAM, Postgres RAM, restarts, integration errors, Railway usage). Baseline today: HA 955 MB, backend 278 MB (RSS 103 MB), Postgres 47 MB, usage $3.09 at 30.7% of the period; Railway's own projection ($6.48) does not match its metrics, so the **daily increase** of `get-bill` is the measure that counts.

| Metric | Before | After restart (12:52) | +1 h | +24 h | +72 h |
|---|---|---|---|---|---|
| HA RAM (Railway) | 935-955 MB | 632 MB (-32 %) | to fill | to fill | to fill |
| HA CPU | 0.001-0.002 core | start-up only, then idle | | | |
| HA loaded components | 184 | 165 (entities 115 = 115, same domains) | | | |
| Backend RAM (Railway / RSS) | 278 / 103 MB | | | | |
| PostgreSQL RAM | 47 MB | | | | |
| Restarts | 0 in 23 h | | | | |
| Integration errors | 143 log lines in 23 h (noise) | | | | |
| Railway usage (get-bill) | $3.09 | $3.12 | | | |

Switched 2026-12-21 12:47 Bangkok (`HA_CONFIG_PROFILE=minimal`, deployment c9ebc50f). Rollback: set the variable to `default` and redeploy with a commit that contains start.sh. Note: changing a variable on this service auto-deploys the stale `main` branch ("Initial commit", Railpack, fails harmlessly); always follow with `redeploy` of the feature commit.

## +1 h check (21 Dec 2026, 13:59 Bangkok)

| Item | Value |
|---|---|
| Services (app, Postgres, homeassistant) | all deployments SUCCESS, no failed or restarted deployments since 12:58 |
| HA deployment | unchanged since the merge deploy (05:58Z), no new restarts |
| Usage / projected | $3.15 / $6.58 (was $3.12 / $6.54 at the minimal-profile check) |
| HA / backend / Postgres RAM and CPU | not sampled this time (no metrics tool in this session); the 632 MB HA figure stays the last measurement. To be sampled at +24 h |

No deviations.
