# Railway cost audit and optimization proposals (21.12.2026)

Read-only audit. Nothing was stopped, changed, resized or created. Other projects were only read.
Source: Railway metrics (RailQL) for 11 Dec 16:23 UTC to 21 Dec 04:39 UTC (9.5 days), Railway docs for rates.
Rates (docs.railway.com/pricing/plans): RAM $10/GB-month, vCPU $20/month, egress $0.05/GB, volume $0.15/GB-month. Hobby = $5 fee that includes $5 of usage.
Everything marked *estimate* is computed from metrics, not read from an invoice (Railway gives no per-service cost).

## 1. The main finding: the Railway projection looks too low

- Bill so far: usage **$3.09** after 30.7% of the period. Railway's own projection: $6.48.
- Recomputing the cost from `memory.byte_seconds` with the published rate gives $2.75 for memory alone, which matches the bill. So the pricing model is right.
- At the **current** memory levels the run rate is about **$0.65-0.75 per day, about $20 per month** (estimate). Railway's projection does not reproduce from its own metrics. Verification plan: read `get-bill` again tomorrow and compare the daily increase (see section 9).
- HA is the single biggest item: 955 MB right now = about **$8.9/month**, more than the whole $5 plan on its own.

## 2. Per-service table (estimate, steady state at current memory)

| Project | Service | RAM avg / now | Peak | CPU | Storage | $/month | Possible saving |
|---|---|---|---|---|---|---|---|
| smart-home | homeassistant | 912 MB / **955 MB** (limit ~954) | 955 | ~0.002 core | 55 MB | **8.90** | to ~4.2 at 450 MB, section 4 |
| smart-home | app (API + web) | 183 MB / 278 MB | n/a | low | none | 2.59 | to ~1.4 (see 5) |
| smart-home | Postgres | 49 MB / 47 MB | 49 | ~0 | 174 MB | 0.44 + 0.03 | none |
| polyroots-backend | telegram-bot | 178 / 188 MB | 218 | ~0.001 | none | 1.75 | his project, not touched |
| polyroots-backend | backend | 85 / 69 MB | 172 | ~0.002 | none | 0.64 | |
| polyroots-backend | Postgres | 47 / 45 MB | 49 | ~0 | 180 MB | 0.42 + 0.03 | |
| boomerang-website | web | 102 / 142 MB | n/a | ~0 | none | 1.32 | static site on a server; a free static host would remove this (his decision) |
| investments (production) | Postgres | 51 / 53 MB | n/a | ~0 | 163 MB | 0.50 + 0.02 | no app services run in production, check if this DB is used |
| investments (staging) | trading-view | 130 / 132 MB | n/a | ~0 | 95 MB | 1.23 | stop staging when not testing |
| investments (staging) | analytics-bot | 61 / 57 MB | n/a | ~0 | none | 0.53 | same |
| investments (staging) | analytics-trader | started recently / 50 MB | n/a | ~0 | none | 0.47 | same |
| investments (staging) | Postgres | 90 / 84 MB | n/a | ~0 | 484 MB | 0.78 + 0.07 | duplicate DB pair, see below |
| investments (staging) | Postgres-360V | 55 / 56 MB | n/a | ~0 | 221 MB | 0.53 + 0.03 | same |
| investments (staging) | wallet-api, wallet-web | not running | n/a | n/a | none | 0 | |
| carefree-motivation | 3 services + Postgres | not running | n/a | n/a | 146 MB volume | ~0.02 | nothing to save |

Totals (estimate): smart-home **$11.9**, all other projects **$8.3**, volumes and CPU about $0.4. Workspace run rate about **$20/month**.
Egress is negligible everywhere: the largest is HA at 58 MB and analytics-bot at 72 MB in 9.5 days (under $0.01).

Specific checks requested:
- **Unused services:** carefree-motivation has nothing running (only a 146 MB volume). investments production has only a database running.
- **Dev / production:** smart-home has only `development`. investments has `staging` running 5 services and `production` running only Postgres.
- **PR deployments:** none seen in the project/environment lists.
- **Duplicate databases:** investments/staging has two Postgres (`Postgres`, `Postgres-360V`), investments/production has one more. Not touched.
- **Serverless (sleeping):** the Hobby plan page does not say whether services can sleep, so not verified. HA and the Smart Home app need to be always on (WebSocket, scheduler), so they are not candidates anyway.
- **Hard fact:** the other four projects alone cost about **$8.3/month**, which already exceeds the $5 plan. A $5 workspace is **not reachable** without changing those projects, no matter what Smart Home does.

## 3. Why Home Assistant uses 900+ MB

Facts:
- Memory grows slowly and flatly: 910 MB at +6 h, 925 MB at +12 h, 941 MB at +16 h, 955 MB since +20 h. It is pinned at the 954 MB limit.
- The figure may include **page cache** (file cache that the kernel frees under pressure). If so, the real resident memory is lower and nothing is leaking. This cannot be told from outside; the container cannot be inspected from here. This is the first thing to measure (see test plan).
- `configuration.yaml` contains only `default_config:`. That loads about 40 components that a gateway does not need: bluetooth, usb, dhcp, ssdp, zeroconf, cloud, assist/conversation/stt/tts, mobile_app, my, analytics, energy, media_source, stream, go2rtc, webhook, history, logbook, recorder with statistics.
- Active integrations: Xiaomi Home (custom, about 40 entity platforms loaded), Tuya, Open-Meteo, sun, backup. About 25 entities are used by our app; the app uses only `subscribe_events state_changed`, `get_states`, `/api/states` and `/api/services` (including `weather.get_forecasts`). **It does not use history, logbook, energy, voice, Bluetooth or the mobile app.**
- Logs: 143 error/warning lines in 23 h, all noise: missing translations for platforms (`Invalid domain tuya.light` etc., one burst at startup), Xiaomi component deprecation warnings (HA 2027.x), and 4 failed login attempts on the public URL from one IP (supports removing the public domain).
- CPU is about 0.002 core, so there is no busy loop. Update frequency is low.
- A real leak is not proven: the curve flattens at the limit. Cannot be excluded without in-container measurement.

## 4. Minimal Home Assistant configuration (proposal, nothing applied)

Replace `default_config:` with an explicit list. Needed: `http`, `api`, `websocket_api`, `auth`, `onboarding`, `frontend` (needed for adding integrations and OAuth), `config`, `backup`, `sun`, `homeassistant`. Candidate `recorder` settings: `purge_keep_days: 1`, `commit_interval: 60`, `exclude` everything except a few domains; or disable recorder entirely if Xiaomi/Tuya/Open-Meteo still work (our app keeps its own history).

| # | Optimization | Expected saving (estimate) | Functional impact | Risk | Test | Rollback |
|---|---|---|---|---|---|---|
| 1 | Explicit component list instead of default_config | 100-250 MB | none for our app; no Bluetooth/voice/mobile app | an integration needs a hidden dependency (zeroconf/ssdp for Xiaomi LAN) | restart in staging copy, check Xiaomi/Tuya entities and WebSocket | restore `default_config:` and restart (1 min) |
| 2 | Recorder: 1 day, commit 60 s, exclusions (or off) | 30-100 MB, less disk writes | no HA history graphs (we do not use them) | statistics/energy dashboards stop | check state events still reach our hub | revert config block |
| 3 | Disable noisy loggers (`logger: default: warning`) | small | none | harder debugging | none | revert |
| 4 | Pin the image tag (not `stable`) | none | avoids surprise memory jumps after pulls | manual updates | n/a | previous tag |
| 5 | Measure in-container RSS before and after (HA System Monitor or `docker stats` equivalent) | tells whether 955 MB is cache | none | none | compare for 1 h | n/a |

Realistic target: **400-550 MB** (estimate, "требует проверки"). 350 MB is possible only if recorder is off and few platforms load; it is not guaranteed. Memory limit should stay as is until the measurement is done.
Procedure before any change: take an HA backup (Settings, Backups, password protected, download to Mac), then change config, then restart, then compare memory after 1 h and 12 h.

## 5. Smart Home backend and PostgreSQL

- `app` uses 278 MB now (183 MB average): Fastify, the built web, WebSocket client, 30 s scheduler, Tuya polling (15 s while irrigation active, 10 min otherwise), SSE. Node's default heap is generous; setting `NODE_OPTIONS=--max-old-space-size=128` plus a pool size of 3-4 could bring it near 150-180 MB (estimate, saves about $1/month). Needs a test after the change.
- pg pool is `max: 10` (apps/api/src/db/index.ts). For one home it can be 3-4. Postgres itself uses 47 MB and the database is about 54 MB of data.
- No data retention exists: `audit_log` (33 rows), `weather_hours` (57 rows, 24 per day), `irrigation_meter`, `irrigation_runs` grow slowly (tens of MB per year at most). A retention job is **not needed now**; revisit at 100k rows.
- Indexes: unique keys exist on schedule runs; query volume is tiny. No Redis, workers or extra services are needed.
- Memory leaks: no sign; the app memory is stable between 183 and 278 MB. 278 MB is partly the recent deploy and cache.

## 6. What the backend can do without Home Assistant

| Function | Today | Without HA | Verdict |
|---|---|---|---|
| Weather and forecast | HA Open-Meteo entity (`weather.get_forecasts`) | direct `api.open-meteo.com` call (free, no key, hourly forecast + past precipitation); needs latitude/longitude as a non-secret env var | **Move to backend**, saves nothing alone but removes a hard HA dependency for irrigation rules; safe: stale data already means skip |
| Tuya irrigation | OpenAPI direct plus HA valve entity | already direct; HA valve entity only duplicates state | HA entity can go later (events via Tuya message service are possible but need a separate Tuya subscription, not now) |
| Xiaomi fridge/washer | HA Xiaomi Home integration | no official public API; unofficial clients rejected earlier | **Needs HA** |
| TCL AC | planned via HA custom integration | no official API | **Needs HA** (or none) |
| LifeSmart | planned local/cloud | official Open Platform pending approval | does not need HA if approved, otherwise a HA integration |
| SolarCloud, cameras | not connected | cameras: keep video local, see section 8 | later |

So HA is required only for Xiaomi and TCL (and maybe LifeSmart). Moving weather out of HA lets HA be restarted or replaced without breaking schedules.

## 7. Hosting options for Home Assistant

Prices are indicative and **not verified** for Thailand (assumed 33 THB per USD); nothing is bought.

| Option | One-time | Monthly | Pros | Cons / risks |
|---|---|---|---|---|
| A. Railway, optimized (400-550 MB) | 0 | $4.2-5.1 (140-170 THB) | no hardware, private network to the app, already working | 1 vCPU/1 GB limit; cost is memory-driven |
| A0. Railway as is (955 MB) | 0 | **$8.9** (290 THB) | none | at the memory limit, OOM risk, not acceptable long-term |
| B. MacBook (HA in a VM or container) | 0 | about 50-80 THB electricity | free | not 24/7 (sleeps, travels), Railway link needs a tunnel; Xiaomi/Tuya state stops when off |
| C1. Raspberry Pi 4/5 (4 GB) with case, PSU, SD/SSD | about 3,500-5,000 THB | about 15 THB | 24/7, low power, local LAN access to cameras/LifeSmart/Daikin | SD card wear (use SSD), power/internet cuts in Phuket, you maintain it |
| C2. Mini-PC N100, 8 GB | about 5,500-8,000 THB | about 30-50 THB | strong, can also run cameras (Frigate) later | higher price, fan noise |
| C3. Home Assistant Green | about 3,500-4,500 THB (availability in Thailand not checked) | about 10 THB | turnkey, supported | less flexible, price/availability to verify |
| D. Existing personal VPS (1 vCPU/1 GB, Ubuntu, mentioned in early notes; **confirm it still exists**) | 0 | existing cost | no new spend | 1 GB is tight for HA plus the OS; needs swap, TLS and an IP allow-list or tunnel to Railway |

Payback of a home device versus Railway HA (estimate): Pi 4,000 THB / (170 - 15 THB) = about **26 months** against the optimized Railway HA, or about **14 months** against today's 955 MB HA. The hardware also gives local access to LifeSmart/Daikin/cameras, which Railway can never have.

Link between Railway and a home HA, without opening any home port: (1) outbound-only tunnel (Cloudflare Tunnel with Access service token, or Tailscale) with the HA token; (2) a small home agent that connects outbound to the Railway backend. Both need your decision and an account, so nothing is proposed for execution now. HA on Railway today is reached over the private network only.

## 8. Cameras, backups, cost control

**Cameras (2 Nomi/LifeSmart).** One 1080p stream is about 1-4 Mbit/s, so about 0.5-1.3 TB per month per camera if watched 24/7; Railway egress would cost about $25-65/month per camera. Therefore: **never route video through Railway.** Rule: video stays on the home network (RTSP/ONVIF to a local device or the vendor app); Railway gets only events (motion, status), snapshots on demand, and short clips by explicit request. Not built, and not planned without a local device.

**Backups (no Railway Pro).** Railway backup availability on Hobby was **not verified** (the pricing page does not mention it). Economical plan:
1. Postgres: scheduled encrypted `pg_dump` (weekly, kept 4) to storage you already own; or an on-demand dump from the owner screen. Size about 1-5 MB. Needs a storage decision from you (Google Drive, iCloud or Mac); not created.
2. HA: built-in backup (password protected) downloaded monthly and after every integration change. Contains tokens, so never to GitHub.
3. App settings and users live in Postgres, so they are covered by item 1. Automations (schedules) too.
4. Re-setup checklist (docs/infrastructure/HOME-ASSISTANT-PERMANENT.md) keeps recovery at about 30 minutes without any backup.

**Cost control (proposal).**
- Target Smart Home budget: see the variants below. Alerts: in Railway, Usage, set an email alert at $5 and $8 (no hard limit, because a hard limit would stop the whole workspace; not set without your agreement).
- Limits: HA 600 MB after optimization (until measured, leave as is), app 256 MB, Postgres default.
- Monitoring: this audit's RailQL queries (memory avg by service, byte_seconds) once a week; `get-bill` compared with the estimate.
- Review: first of each month and after every new integration.

## 9. Operating variants

Workspace figures include the other four projects at today's $8.3 unless "trimmed". Smart Home cost is the part this repository controls.

| Variant | Smart Home architecture | Smart Home $/month | Workspace $/month | One-time | Keeps | Lost |
|---|---|---|---|---|---|---|
| **Minimal** (target near $5) | app (about 150 MB) + Postgres on Railway; **no HA on Railway**; weather direct; Tuya direct | about 2.0 | about 10.7, about 5.9 if you also switch off investments staging and move boomerang to static hosting | 0 | irrigation, schedules, weather, history, users | live Xiaomi fridge/washer and TCL (they need HA) until a home HA exists |
| **Optimal** | app + Postgres + HA optimized to 450 MB, weather direct | about 6.1 | about 14.4, about 9.6 trimmed | 0 | everything working today | nothing; TCL fits (about +40 MB) |
| **Extended** | optimal + TCL + LifeSmart + more entities, HA 600 MB | about 7.5 | about 15.8, about 11 trimmed | 0, or 3,500-8,000 THB if a home device is added for LifeSmart/cameras | all planned integrations, local cameras via home device | none, but video must stay local |

Honest conclusion: **$5 for the whole workspace is not reachable** with HA running on Railway, and only reachable without HA if the other projects are also trimmed. **$7-8 total is not reachable either** unless the other projects drop by about $5. The realistic goal for Smart Home alone is about **$6 (Optimal)**, falling to about **$2.5** if HA moves to a home device (Pi, about 26 months to pay back at the optimized rate).

Transition plan (after your approval): 1) back up HA and Postgres; 2) apply HA minimal config in steps with 1 h measurement each; 3) switch weather to direct Open-Meteo in the backend (code change, tested); 4) set app Node heap and pool size; 5) re-check cost after 3 days; 6) only then decide on a home device.

## 10. Decisions needed from Oleg

1. Do the minimal HA configuration (steps 1-5 in section 4, after a backup). No cost, no resource increase.
2. Do not raise the HA memory limit before the measurement. The container is at its limit now, so an OOM restart is possible; the restart is automatic and state is on the volume.
3. Approve direct Open-Meteo weather in the backend (code, tests, PR #1 commit).
4. Decide whether to look at the other projects (investments staging, boomerang) yourself; I changed nothing there.
5. Confirm whether the personal VPS still exists and whether a home device (Pi/mini-PC/Green) is of interest; nothing is bought or registered.
