# LifeSmart SPOT Mini (SL_P_IR_V2): infrared control, findings (22.12.2026)

Sources: pinned library MapleEve/lifesmart-for-homeassistant (4e650ac, `core/protocol.py`, `local_tcp_client.py`, `services.py`), its copy of LifeSmart's platform docs, earlier LIFESMART-CAMERAS-SPOT.md. Nothing was sent to the device.

## What the local protocol can do (Подтверждено по коду библиотеки)
| Way | Packet | Needs | Feedback |
|---|---|---|---|
| Run a learned remote key | `RunA` on `/ai` with `{category, brand, keys, ai}` | `ai` = id of a **virtual remote saved in the hub** (made in the LifeSmart app) | none |
| Universal code library | same packet with `idx` instead of `ai` | category, brand, code index; library notes support "may be limited by firmware" | none |
| Raw IR code | `epCmdA` `sendcode` (`type 1`, byte data) or `rfSetVarA` key 193 | the encoded IR frame in the hub's own format | none |
| AC as one packet | `ir_control` with `{power, mode, temp, wind, swing, key}` | `ai` or `idx` as above | none |

## What it cannot do locally (Подтверждено)
- List IR remotes or profiles ("本地协议不支持红外遥控器列表查询"): the `ai` of the bedroom remote cannot be read over the local protocol.
- Report whether the air conditioner obeyed (IR is one-way). Any state is "by the last command".
- Learn a new IR code over the local API: learning is done in the app.

## Official ways to get the `ai`
1. LifeSmart Open Platform cloud API (`GetRemoteList`): needs the app approval, currently **Review Failed**.
2. Reading it from the app's traffic or storage: **not done**, it would bypass the vendor's authorisation.
So the existing saved remote cannot be used today.

## What is left (Требует проверки)
- **Universal library (`idx`)**: needs the exact brand, model and the code number that works with the bedroom unit. Only the vendor's app/cloud knows the index table; a wrong index would send a wrong command.
- **Raw IR frames**: Daikin remotes use a documented 3-frame protocol, but the hub's frame encoding for `sendcode` is not documented in the library; it would need a physical learning test and the Daikin FTKF09YV2S remote model. Not attempted.

## Decision
No IR command is implemented and no switch is shown: there is no confirmed way to address the bedroom remote. When the owner provides the AC brand/model and screenshots of the remote in the LifeSmart app (and, if wanted, applies for Open Platform again), the first stage would be: separate on and off commands (never a power toggle), then temperature, each through the existing agent command channel with a whitelist of known keys, a 30 s lifetime, no automatic retry, its own owner switch (default off) and `climate.control`. The UI would show "by last command", never a measured room temperature.
