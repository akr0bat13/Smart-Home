# LifeSmart: cameras and SPOT Mini (22.12.2026)

## Cameras NOMI-IPC-LS288EN (decision: postponed until a home server exists)
- Camera 1 (LAN, online): HTTP 80 and RTSP 554 respond. RTSP asks Digest login (401). ONVIF device service answers on 80 and declares media, ptz, imaging, event, analytics, deviceIO (checked without credentials).
- Camera 2: offline at check time, not probed.
- The Smart Station does not expose cameras through its local API (13 devices, no cameras).
- Not confirmed: stream URI, PTZ movement, credentials location (none searched, nothing guessed).
- Not done on purpose: no go2rtc/FFmpeg/relay, no Railway video, no camera credentials stored.
- Later: direct view and PTZ through a home server in the LAN. The Cameras section keeps showing the true integration status.

## SPOT Mini SL_P_IR_V2
- Local TCP protocol (library MapleEve/lifesmart-for-homeassistant): can send an IR key only for a learned remote id (`ai`) or raw IR data. It cannot list remotes/profiles and gives no feedback.
- So the app cannot discover saved IR profiles locally, and cannot know the real state of the controlled appliance. Any state would be "by the last command".
- Listing profiles needs the LifeSmart cloud API (Open Platform app is Review Failed). Not blocking PR #4.
- No real IR command is sent without owner approval. The bedroom Daikin and TCL are not duplicated.
