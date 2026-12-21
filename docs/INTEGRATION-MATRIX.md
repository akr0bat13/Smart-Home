# Integration matrix (v0.3 research, 20 Dec 2026)

Tags: [C] confirmed from source, [P] probable, [?] needs check. Nothing here has been tested against real accounts yet.

| Vendor | Existing account | Dev keys needed | Direct from Railway | Local control | Import existing devices | Home gateway needed | Limits | Recommended |
|---|---|---|---|---|---|---|---|---|
| TCL Home | Yes: username+password of the TCL Home app [C] | No official program found [P]; unofficial client reuses the TCL Home Android app identity (app id, user agent, signing) [C] | Technically yes, but it means posing as the TCL app | No | Yes, `get_things` returns the account's devices [C] | No | Unofficial, reverse-engineered: account ban risk (author advises a separate shared account) [C]. Thailand host/region unverified [?]. Captcha rule exists [C]. Energy sensors refresh hourly [C] | Not in our own code (conflicts with the rule "do not pose as another app"). Only via Home Assistant, as the owner's explicit choice |
| Xiaomi Home | Yes: Xiaomi account OAuth 2.0, password not stored [C] | The official HA integration uses Xiaomi's own OAuth app registered for Home Assistant [C]; our app would need its own Xiaomi OAuth/MIoT partner access [?] | Not without our own registered OAuth app | Only via a Xiaomi central gateway (sold in China) [C] | Yes, by region; multiple accounts supported [C] | No (cloud), HA for the official client | Thailand is not in the HA integration's region list; Singapore is the nearest [C]. Push via cloud MQTT, no polling [C]. IR/BLE/virtual devices unsupported [C] | Official HA integration in Home Assistant (cloud, Singapore region), read-only first |
| Tuya (irrigation) | Yes: Smart Life/Tuya app QR + User Code (in HA) [C] | Own free Cloud Project (Access ID/Secret) for direct use [P] | Yes, official OpenAPI | Possible for some devices, not needed | Yes, by linking the app account to the cloud project [P] | No | Cloud trial limits and periodic renewal [?]. Multi-channel valves appear as channels [C] | Direct Tuya adapter in our backend via own Cloud Project, read-only first |
| LifeSmart | Yes (cloud) | App Key/Token, application is Under Review | Yes after approval | Yes: hub LAN port 8888 with hub login (default admin/admin in the community project) [C], no keys | Yes | Yes for local (Railway cannot reach the home LAN) | Hub model LS082WH not confirmed in community docs [?]; locks need enablement; Thailand cloud region issue [?] | Wait for approval; in parallel read-only LAN check from the owner's Mac |
| SolarCloud | Unknown vendor | Unknown | ? | ? | ? | ? | No access yet | Wait for access, read-only |

## Findings that change the plan
1. TCL and Xiaomi have no path that fits our rules inside our own Railway code:
   - TCL: only unofficial, built on the TCL Home app's identity.
   - Xiaomi: the available OAuth identity belongs to Home Assistant's integration.
2. Home Assistant (HA) as an integration gateway covers TCL, Xiaomi, Tuya and LifeSmart local. Our app stays the only UI and talks to HA through one `HomeAssistantAdapter`.
3. Tuya is the only one of the three that works with our own free developer project.

## Gateway options (need owner decision)
| Option | Cost (estimate) | Reliability | Upkeep |
|---|---|---|---|
| HA container on Railway (second paid service + volume) | ~$5-10/month extra [?] | Good for cloud vendors; cannot reach LifeSmart LAN | Updates, HA token handling |
| HA at home (mini PC/Raspberry Pi, purchase) | hardware ~3-6k THB [?] + secure tunnel | Best: also LifeSmart local | Home hardware, tunnel (Tailscale) |
| No gateway: Tuya direct only, wait for LifeSmart/Xiaomi/TCL | $0 | n/a | none |

HA is used only for the integrations; the app keeps its own accounts, RBAC and Activity Log. A single HA long-lived token would live in Railway Variables.
