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
