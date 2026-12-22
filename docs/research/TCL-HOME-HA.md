# TCL Home through Home Assistant — research (no install, no commands)

Source: README of `nemesa/ha-tcl-home-unofficial-integration` (read via a cached copy; repo not cloned, nothing installed). Tags: **Подтверждено** (README says so) / **Вероятно** / **Требует проверки** (not shown for our unit).

## Answers
| Question | Finding |
|---|---|
| Model support (TAC-BR25CSV / BreezeIN) | README lists device *types* (split AC, split AC with fresh air, portable, window, duct, dehumidifiers, purifiers, cylindrical). **No model list; BreezeIN / TAC-BR25CSV not mentioned.** Unknown devices appear as "remotes". **Требует проверки** |
| Thailand region | **Not stated** in README. TCL Home account region must match; **Требует проверки** |
| Authentication | Username and password of the **TCL Home** app. Reverse-engineered from the Android app. **Подтверждено** |
| Cloud or local | Not stated; reverse-engineered app protocol → **cloud** (TCL servers). **Вероятно** |
| Works with our HA Container on Railway | It is a HACS custom component (`custom_components/tcl_home_unofficial`). Container has no add-on store; the folder would have to be baked into our `infra/homeassistant` image or copied to the `/config` volume, then HA restarted. Technically possible. **Вероятно** |
| Account risk | Author recommends a **separate TCL Home user** with devices shared to it because TCL may ban the account. Using a reverse-engineered client is likely against TCL's terms. **Подтверждено (warning) / Вероятно (ToS)** |
| Activity | 105 commits, 37 open issues, 10 open PRs, no releases listed, no last-commit date visible. Moderate/uncertain. MIT licence |
| Official/local alternatives | No public TCL API known. Options: IR control through a blaster (LifeSmart SPOT Mini already owned, but cloud-bound), or a Wi-Fi/IR bridge; not evaluated. **Требует проверки** |

## Function table (per README; "Подтверждено" = stated by README, **not** verified on our unit)
| Function | Read | Control | Подтверждено |
|---|---|---|---|
| Power | yes | yes | README |
| Target temperature | yes | yes | README |
| Current temperature | yes | – | README |
| Mode (auto/cool/heat/fan/dry) | yes | yes | README |
| Fan speed | yes | yes | README |
| Swing / vanes (vertical, horizontal) | yes | yes | README |
| Sleep, eco, healthy, drying, screen light, self-clean | yes | yes | README |
| Energy and run-time (hourly) | yes | – | README |
| Timer | not mentioned | not mentioned | **Требует проверки** |
| Connection state | not mentioned | – | **Требует проверки** |

## Use in Smart Home automations (only after a verified connection)
Daily on at a time; off at night; off when a door sensor reports open (needs LifeSmart sensors); hold a target temperature (condition on room temperature). All as ordinary automation actions through `HomeAssistantAdapter` with the user's `climate.control` right.

## Plan (needs the owner's approval; nothing done)
1. Owner creates a **separate TCL Home account** and shares the AC to it (his action).
2. Add the component to the HA image in a branch, deploy to HA (no paid change).
3. Read-only check of entities; **no command** until approved.
4. Map to `HomeAssistantAdapter`, then a supervised power-on test chosen by the owner.
Stop if the model is not recognised or login fails.

---
## Update 21.12.2026: source, issues, compatibility, instructions (still nothing installed)
Read: `manifest.json`, open issues list, latest commits (GitHub API through a cached fetch; the code itself was not executed).

**Project state.** Version **3.16.0**, `iot_class: cloud_polling`, no extra Python requirements, no minimum HA version in the manifest. Latest commits: 2026-05-22 (v3.16.0), 3.15.x on 2026-05-21. About 20 open issues/PRs, newest from 2026-12-17; the maintainer seems to release in bursts and several items (HA 2026.11/2026.12 deprecation warnings #103/#108) are unanswered. **Вероятно:** works but needs care after HA updates.

**Relevant issues.** #96 *Invalid authentication on setup* (EU region, two accounts, **also failed with a device shared to a second account**); #91 EU API returns binary unless gzip/JSON are forced (fixed by headers; #95 PR for "Unknown error" on login); #100 *TAC-19CSD/MEI2 split AC not discovered* (a TCL model not found — same risk for TAC-BR25CSV); #97 an unsupported device without an AWS shadow can break refresh; #93 integration did not restart after power loss; #101/#102 missing timeout in setup. **Nothing about Thailand/Asia and nothing about a ban in the visible issues.** Regions seen: EU only.

**Shared-device question (the owner's plan).** The author advises a separate account with devices shared to it. Issue #96 shows sharing can fail at login/discovery for at least one user. So "control a shared AC" is **Требует проверки**, not assured. TCL Home normally shows shared devices to the second account; whether the cloud returns the AWS shadow for shared devices is unknown.

**Compatibility with our HA Container.** Our image is `ghcr.io/home-assistant/home-assistant:stable` (not pinned) and already bakes one custom component (Xiaomi Home v0.5.0) into `/defaults/custom_components`. TCL can be baked in the same way from a pinned tag (`v3.16.0`) — no HACS needed. Warnings seen on HA 2026.12 are deprecations, not failures. Recommended before: pin the HA tag and keep a note of the current version.

**Risks.** Unofficial cloud client → possible account lock (use the separate account); TCL could change its API at any time (no local fallback); polling adds load on TCL cloud (keep default interval); credentials (TCL Home login) will live in HA's config on the volume (covered by the backup plan; never in logs or GitHub).

**Installation plan (needs the owner's "yes").**
1. Owner creates a **new TCL Home account** (not his main one) and shares the AC to it from the TCL Home app; he confirms the AC is visible in the second account. No changes to the AC settings.
2. Branch change in `infra/homeassistant/Dockerfile`: clone `nemesa/ha-tcl-home-unofficial-integration` at tag `v3.16.0`, copy `custom_components/tcl_home_unofficial` to `/defaults/custom_components`; `start.sh` seeds it if missing. Redeploy HA (existing volume is kept). No new Railway service.
3. In the HA UI (temporary private access, see HA doc) add the integration "TCL Home" with the **second** account's login. The owner types the password himself.
4. **Read-only phase:** list entities via `/api/integrations/homeassistant/entities`; do **not** call any service; the Smart Home allowlist exposes no TCL commands. Record which entities exist (power, temperature, mode, fan, swing, energy, timer, connectivity).
5. Report to the owner; only then design commands through `HomeAssistantAdapter` with RBAC, Activity Log and device-confirmed state, and a supervised first command chosen by the owner.

**Rollback.** In HA: remove the TCL integration entry; in the repo revert the Dockerfile commit and redeploy; delete the second TCL account's session/devices in TCL Home if desired. The owner's main TCL Home account is never touched. Stop immediately if login loops (#96-style) to avoid repeated failed logins.

---
## Update 21.12.2026 (evening): installation approved (read-only, service account)
- Owner approved the install and a **separate TCL Home service account**, read-only phase (no commands).
- Upstream has **no release tags**; the image pins commit `fdba4d7` = manifest 3.16.0 (2026-05-22). Network hosts seen in the code: TCL account/cloud endpoints and AWS Cognito/IoT only (cursory read, not a full audit).
- HA image pinned from `:stable` to `2026.12.3` (the digest `stable` had on 2026-12-21) so the rebuild does not upgrade HA unexpectedly. The running container's exact version was not readable without the HA token; a patch-level difference is possible.
- Rollback: revert this commit, redeploy HA (volume kept), remove the TCL entry in HA, delete the service account's session.

---
## Result of stage A, 22.12.2026 (read-only; no command was sent)
Source: HA diagnostics export from the owner (identifiers not copied here) and a screenshot of the HA device page.

| Parameter | Status | Note |
|---|---|---|
| Connection | **Подтверждено** | Thailand region, shared device visible from the service account, online |
| Power | **Подтверждено** (read) | on at the time of reading |
| Current temperature | **Подтверждено** (read) | 25.8 °C |
| Target temperature | **Подтверждено** (read) | 26 °C |
| Mode | **Подтверждено** (read) | Cool; HA modes auto/cool/dry/fan_only/heat/off |
| Fan | **Подтверждено** (read) | 7-step scale Auto, 1–6, Turbo; reported 2 |
| Vanes | **Подтверждено** (read) | vertical and horizontal direction as separate values |
| Extras (read) | **Подтверждено** | ECO, AI ECO, screen, beep, self-clean, filter alert, error list (empty), outdoor temperature, compressor frequency |
| Temperature limits | **Требует проверки** | unit reports 16–31, the integration setting says 16–36 → Smart Home does not show a range yet |
| Model name TAC-BR25CSV | **Требует проверки** | the cloud returns a product type, not the model |
| Update from the physical remote | **Требует проверки** | needs the owner's remote press; HA polls the cloud every 60 s |
| Commands | **Не включены** | by design in this stage |

**Smart Home (read-only):** the climate entity is added to the existing live device list from the HA WebSocket cache (no extra request, no new polling). The AC appears in Climate, Rooms, Home, Favorites, Device Details and the Integrations list as "TCL Home". Controls stay disabled because the device has no control capability; the server also refuses writes in Live mode.

## Plan of the first controlled test (needs the owner's approval, nothing is sent before)
1. **Remote press, read only.** The owner presses temperature +1 on the physical remote and back; we watch the HA entity and Smart Home update (expected within about 60 s).
2. **First command in HA itself (not Smart Home):** the owner, present at the AC, sets the target temperature 26 → 25 → 26 °C in the HA device page while the AC is running. Success = the AC changes and the entity confirms. Power off/on, mode and fan only after this passes.
3. **Smart Home control:** allowlisted commands (power, target temperature, mode, fan, vanes), resolved server-side, RBAC `climate.control`, owner toggle in "Реальные команды" (off by default), Activity Log, state confirmed from the gateway before "done", global lock kept. Then one supervised command from the app, chosen by the owner.
Stop on any login loop, unexpected mode change or error code.
