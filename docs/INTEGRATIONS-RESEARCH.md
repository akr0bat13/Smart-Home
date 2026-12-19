# Integrations: access instructions

Tags: Confirmed / Probable / Needs check. Nothing is registered or connected without the owner's approval; secrets go only into Railway Variables or the encrypted integrations screen.

## LifeSmart (first)
Official page: https://www.ilifesmart.com/open/ (not readable from the build sandbox: robots.txt/blocked) 
1. Open the Open Platform login (`ilifesmart.com/open/login`); the site may open in Chinese, use the language menu top-right. [Probable, from a community HA integration README]
2. Sign in/register a developer account (owner does it in the browser). Whether review or company verification is required: [Needs check].
3. Create an application "Smart Home" and note the App Key and App Token (shown on the app page). Fields requested (name, description, contact) [Needs check].
4. Download the official "LifeSmart Cloud Platform API" document from the platform's docs section: it defines request signing and user authorization.
5. User authorization: the existing LifeSmart app account (email/user ID + password) is exchanged once for a user token; the password is not stored. [Probable]
6. Region: the Thailand account reports region `th`; community clients build host `api.th.ilifesmart.com`, which does not resolve, then fail with error 10004 "sign error" (public issue on MapleEve/lifesmart-for-homeassistant). Candidate fixes to test read-only: the global/default host from the official doc, or the nearest official regional host (e.g. Singapore/China). [Needs check]
7. If cloud API refuses the Thai region: ask LifeSmart support (open platform contact) to enable the region or give the right host; official alternative is local mode with the hub on the LAN, but it needs the app on the same network (not possible from Railway; would require a home bridge, separate approval).
8. Door locks need extra enablement from LifeSmart. Cameras/siren/security stay read-only.
Don't use keys from other apps.

## TCL Home (TAC-BR25CSV, BreezeIN)
No official third-party API. [Confirmed by earlier research] Options: unofficial cloud client with the owner's account (risk: ToS, breakage), or local/HA path later. Needs: the TCL Home account; a service account + Share Device is preferable. No registration needed on our side now.

## Tuya (irrigation)
Official: Tuya IoT Platform (platform.tuya.com): create a free developer account, create a Cloud project, choose the data center for the account region (Singapore or nearest), subscribe to APIs (Device Status, Device Control), link the Smart Life/Tuya app account by QR. Get Access ID + Access Secret (secret → Railway only). Free tier has limits and may need periodic renewal [Needs check].

## Xiaomi Home (fridge mibx5.fridge.rd01j2, washer mibx5.washer.f35th)
No official public API. Unofficial MIoT cloud login (account password/token, region likely `sg` for Thailand) [Probable]. Risks: account lock, ToS. Recommended: separate Xiaomi service account with Share Device; never reset/rebind existing devices. Read-only first.

## SolarCloud
Vendor of the app is unconfirmed (device on network "SUN2000" suggests Huawei, which uses FusionSolar; "SolarCloud" may be a different brand app). Need from owner: app screenshot of the login/about page. Huawei FusionSolar northbound API needs an official account type and is read-only by design [Needs check]. Inverter stays read-only.
