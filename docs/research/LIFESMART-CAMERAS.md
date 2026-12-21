# LifeSmart and Nomi cameras through Home Assistant — research (nothing installed or connected)

Sources: READMEs of `MapleEve/lifesmart-for-homeassistant` and `iKaew/hass-lifesmart-addon` (cached copies, dates ~Oct 2026). Tags: **Подтверждено** / **Вероятно** / **Требует проверки**.

## The two integrations
| | MapleEve | iKaew |
|---|---|---|
| Modes | Cloud (Open Platform API) **and** Local (Hub IP, port 8888, login admin) | Local (hub LAN, TCP 8888, default password) **or** Cloud |
| Needs Open Platform App Key/Token | Cloud only | Cloud only. **Local needs none** |
| Devices | switches, lights, sensors, SPOT IR/AC services, cameras (2 models listed) | long table: switches, plugs, lights, door/motion sensors, SPOT/IR, A/C panels |
| Cameras | 2 camera models listed; stream support **not stated** | LSI_CAM_* / SL_CAM: only motion, battery, status **binary sensors**; **no stream, no snapshot** (no cloud endpoint documented) |
| Install | HACS | HACS or manual copy |
| Limits | README does not list limitations | local mode lacks IR profiles/AC profile control; locks need Open Platform permissions; SPOT A/C shows no room temperature; some models untested |
A camera sensor in HA is **not** proof of a video stream (confirmed by iKaew's README).

## Questions
1. **Official Open API** — pending approval; the only route that uses LifeSmart's documented cloud. **Подтверждено** (status: Under Review).
2. **Local Smart Station** — both repos talk to the hub on the LAN (port 8888). Whether our LS082WH firmware exposes it with default credentials: **Требует проверки**. Needs a LAN-side client, so HA must be at home or reach the LAN securely.
3. **Through HA** — yes (HACS), local mode without App Key/Token is plausible for sensors, switches and SPOT (**Вероятно**).
4. **Secure Railway ↔ home link** — never open router/camera ports. Candidates: Tailscale (userspace mode in the container + a subnet router at home) or an outbound-only tunnel from a home device. The MikroTik hAP ax lite is an AP; running a client on it is **Требует проверки**.
5. **Cameras via RTSP/ONVIF, independent of LifeSmart** — NOMI-IPC-LS288EN: RTSP/ONVIF support **unknown**; check in the camera/app settings and by the vendor's spec sheet. **Требует проверки**
6. **Stream and snapshots** — only if RTSP/ONVIF exists (then via HA `generic camera`/`onvif`, LAN only). LifeSmart cloud integrations above do not give video.
7. **Motion events / status** — yes as binary sensors (iKaew). **Подтверждено (README)**
8. **Camera privacy control** — no integration exposes a privacy mode. Possible approach: power-cycle via a smart plug (hardware cut) or the vendor app. **Требует проверки**
9. **SPOT Mini / Daikin bedroom AC** — supported as IR/AC services; room temperature not reported. **Подтверждено (README)**
10. **Security modes (arm/disarm), siren** — not documented in either README. **Требует проверки**
11. **Automations** — door sensors, lights, SPOT-driven AC can feed Smart Home automations once connected.

## Options
| Option | Needs | Cost | Difficulty | Limits | Security | Video | Other devices |
|---|---|---|---|---|---|---|---|
| Cloud via HA (MapleEve/iKaew cloud mode) | App Key/Token (Open Platform approval) | 0 THB | low | depends on LifeSmart cloud | credentials in HA | no | yes |
| After Open Platform approval, official API in our backend | approval | 0 THB | medium | API surface unknown | server-side secrets | no | yes |
| Local hub via HA, no extra hardware | HA must reach the LAN | 0 if HA at home; otherwise needs a link | medium | HA currently on Railway | needs secure link | no | yes (sensors, switches, SPOT) |
| Existing MikroTik as link | verify tunnel support | 0 | unknown | untested | good if outbound-only | via RTSP only | yes |
| Small home gateway (e.g. mini PC / Pi class), running HA or a Tailscale subnet router | purchase (**needs approval**, roughly 2,000–6,000 THB, estimate, not a quote) | one-off + power | medium | extra device to maintain | best (LAN-only cameras) | yes if RTSP/ONVIF | yes |

## Camera privacy rules (proposed)
- Camera view is its own right (`cameras.view`), never implied by `devices control`; default off for everyone but the owner.
- No port forwarding; LAN or private tunnel only; streams are not stored by Smart Home.
- Other people already have access to the LifeSmart account: their cloud access is unaffected by our setup; a private mode would be a separate design.

## Next step (needs approval)
Owner checks in the LifeSmart/Nomi apps whether the camera offers RTSP/ONVIF and whether the hub has a local API login. Nothing is connected before that.
