# LifeSmart: local connection plan for the Smart Station LS082WH (research and plan, nothing installed or changed)

Date: 2026-12-22. Tags: **Подтверждено** / **Вероятно** / **Требует проверки** / **Не поддерживается**.
Sources read for this plan: the source code and READMEs of `iKaew/hass-lifesmart-addon` (manifest 1.2.3) and `MapleEve/lifesmart-for-homeassistant` (v2026.05.4), cloned and read, **not run**; earlier notes in `LIFESMART-ALTERNATIVES.md`, `LIFESMART-CAMERAS.md`, `LIFESMART-HOME-CHECKLIST.md`; Notion Device Inventory (hub model LS082WH, IP seen on the router, firmware and local control unknown).

## 1. Answers
| Question | Finding |
|---|---|
| Does the hub support a local connection? | Both integrations ship a **local TCP client** (port `8888`, user `admin`, a "local password", discovery by LAN broadcast with manual IP fallback). That the integrations have it is **Подтверждено**. That **our LS082WH with its firmware** answers on 8888 is **Требует проверки** (never tested). |
| What credentials are needed? | Local mode needs **no App Key/Token and no cloud account**: only the hub's LAN address, port and the local password. The README says the default password is `admin`; whether our hub still uses it, or whether the app shows/sets one, is **Требует проверки**. We do **not** try passwords on the hub. |
| Is the current firmware supported? | Not known: the firmware version is missing in Notion. Neither project lists supported firmware versions or the LS082WH by name. **Требует проверки** (the owner reads it in the app, checklist A2). |
| Does local mode depend on Open Platform? | **No** (Подтверждено by the code: the local client does not use the Open API). The optional "OpenDev" battery reading needs a station-side activation profile from LifeSmart: **not needed**, off by default. |
| What works locally? | Per iKaew's README: device control and live updates for supported devices, scenes stored on the hub, hub status. Experimental: sending saved infrared commands. **Not local:** online IR profiles and profile-based A/C control (cloud only), hub restart. So **SPOT air conditioners are the weakest part locally**. |
| Real models | Door sensors, switches, lights and the siren are listed as supported device families (`SL_SC_G`/`SL_SC_BG` door sensors, `SL_SW_*`/`SL_OL_*` switches, `SL_ALM` siren, `SL_SPOT` IR). The exact models at home are **not known**: the owner must read them from the app (checklist B5). README support is not proof for our units: only single models (`SL_SW_MJ1/2`, `SL_LK_LS`) are stated as tested on real hardware. |
| Can the existing HA be used? | Technically yes (a HACS-style custom component baked into the HA image like Xiaomi and TCL), **but the HA container runs on Railway and cannot reach a LAN address** such as the hub. Both integrations declare `iot_class: cloud_push` in their manifests even though local mode exists: **Требует проверки** whether the local client keeps a persistent TCP connection (it does in the code: a background task holds it), which matters for tunnels. |
| Does the hub allow several clients? | Not documented. A second local client next to the LifeSmart app is **Требует проверки**; the app itself normally talks through the cloud. |

## 2. Getting from Railway to the home network (no ports opened, no MikroTik change, no purchase in this plan)
Railway cannot see 192.168.1.x. The hub must never be exposed to the internet. Options:

| Option | New software | New hardware | Railway | Verdict |
|---|---|---|---|---|
| A. A second HA (or a tiny relay) **at home**, on an always-on machine; it opens an **outbound** connection to our backend | Yes, at home | Only if no always-on machine exists | No new service | **Recommended to evaluate first** (checklist D12). The relay pushes sensor/switch states to the backend; commands come back over the same outbound link. Hub traffic stays on the LAN. |
| B. Tailscale: client inside the HA container on Railway + a **subnet router** at home | Yes, both ends (image change of the existing HA service, no new service) | Needs an always-on device for the router | No new service | Works in principle. Tailscale on the router itself is **Требует проверки**: hAP ax lite is a small unit; containers/extra packages there are unlikely and would be a router change (not allowed without approval). |
| C. MikroTik as a tunnel client | RouterOS config | No | No | **Не в этом плане**: router changes only with separate approval; feasibility **Требует проверки** (version read-only). |
| D. Cloud mode via Open Platform | No | No | No | Blocked: Review Failed. |

Everything here needs the owner's decision before anything is installed. Costs: A and B cost 0 ฿ if an always-on machine already exists; a small home gateway (≈2 000–6 000 ฿, an estimate, not a quote) only with explicit approval.

## 3. Step-by-step plan
**Step 0 (owner, read-only, no changes):** checklist A–D in `LIFESMART-HOME-CHECKLIST.md`: hub firmware and whether the app mentions a local/LAN/developer option or a local password; exact device models; whether an always-on machine exists; RouterOS version (view only).
**Step 1 (me, after Step 0):** decide A or B in a one-page proposal with cost and risk; the owner approves.
**Step 2 (needs approval):** install the chosen link, **read-only**: connect to the hub, list devices. No command is sent. Result table per device.
**Step 3:** map to the existing adapter and UI, read only, in this order: Smart Station status → door sensors → switches and lights → other discovered devices → SPOT and the air conditioners behind it (state shown as **assumed**, never "confirmed", because IR is one-way).
**Step 4 (control, separate approval):** one switch chosen by the owner → other lighting → SPOT commands. Same rules as TCL: allowlist, RBAC, owner switch off by default, state confirmed from the device, global lock.
**Not in this plan:** cameras (separate privacy decision, see `LIFESMART-CAMERAS.md`: status only in the integrations, no video), siren and arming (separate approval), any reset, re-pairing or router change.

## 4. What the owner must do (nothing is changed on any device)
1. Open the hub page in the LifeSmart app: write down the exact model, **firmware version**, and whether a local/LAN/developer option or a local password is shown. Do not change it.
2. List exact models of the door sensors, switches, lights, the siren and SPOT Mini.
3. Tell me whether an always-on computer, NAS or small server exists at home (no purchase needed to answer).
4. Read the RouterOS version of the MikroTik (System → Resources, view only).
5. Decide between options A and B after my proposal.

## 5. Risks
- Default local password `admin` in the README: if the hub still uses it, any device on the LAN can control the hub. A password change is a device setting and needs the owner's approval; not done here.
- Unknown firmware compatibility; community integrations, no vendor support.
- Local SPOT/IR is experimental and one-way: state is a guess.
- A tunnel to the home LAN widens the attack surface: allow only the hub's address and port, nothing else.
