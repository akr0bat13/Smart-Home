# LifeSmart: checks you can do at home (read-only; change nothing on the router, hub or cameras)

Goal: decide between local access, official Open API and RTSP/ONVIF for cameras, while Open Platform approval is pending.

## A. Smart Station (LS082WH) — local access
1. In the **router client list** (read-only), note the hub's IP (earlier seen at 192.168.1.107) and that it stays the same after a router reboot (a DHCP reservation would be a router change: only with your approval).
2. In the LifeSmart app open the hub's settings/about page: write down the **exact model, firmware version** and whether there is a "local control", "LAN", "developer" or "local password" option. Do **not** change it.
3. Do you know a local hub password? (The community integrations expect port 8888 with login `admin` and a default password.) Do not try passwords on the hub; if the app shows or lets you set a local password, tell me where.
4. Ask nothing from the hub yet. I will only test the connection after your approval.

## B. Which devices are on the hub
5. List the **exact device models** from the app (door sensors, light switches, siren, SPOT Mini) — model names appear on the device page. The integrations support SPOT IR/AC and common sensors/switches; sirens and security modes are not documented there.
6. Does the LifeSmart app show **arming modes** (home/away) for the hub? Photo/screenshot only.

## C. Cameras (NOMI-IPC-LS288EN)
7. In the camera settings in the LifeSmart/Nomi app look for: **RTSP, ONVIF, "local stream", "SD-card/NAS", "third-party"**. Screenshot or write "none".
8. Find the camera model's spec sheet or box: it usually lists ONVIF/RTSP. Photo of the label (no serial numbers in chat).
9. Router client list: do the cameras keep a stable LAN IP? (read-only)
10. Do **not** enable any "remote access/port forwarding" option.

## D. Link between Railway and your home (decision input only)
11. MikroTik hAP ax lite: note the **RouterOS version** (System → Resources, read-only). It decides if a secure outbound tunnel is possible; nothing is configured.
12. Is there a PC, NAS or old phone/Raspberry Pi at home that is **always on**? That could host a small relay or HA at no cost.

## What I do with the results
- RTSP/ONVIF present → cameras via LAN-only HA, view right separate from device control, no ports opened.
- Local hub API available → sensors, switches and SPOT through the local integration (HA near the LAN).
- Neither → wait for Open Platform approval (official cloud API); cameras stay in the LifeSmart app.
Purchases (a small home gateway) only after your approval with a price.
