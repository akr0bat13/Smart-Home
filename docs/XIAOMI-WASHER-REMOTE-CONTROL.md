# Xiaomi Mijia Washer Dryer (WD105MJA10TH / MIoT f35th) — remote control research

Status: research only. No command was sent to the machine and no washer code was changed.
Tags: **Подтверждено** / **Вероятно** / **Требует проверки**.

## What the manufacturer says (FAQ KA-582214)
- **Подтверждено (документация Xiaomi):** remote control is activated on the machine panel by holding **Steam + High Temp** together; the "Remote Control" icon lights up. Without it, "interaction with other devices is not supported".
- **Подтверждено:** with remote control on, the door cannot be opened; it has to be switched off first to add laundry. Child Lock on = the app cannot control the machine.
- **Подтверждено:** from the Xiaomi Home app you can choose a program, spin speed (None/400…1200), rinses (1–4), My Time duration, Night Wash, and **start** the programme; Child Lock, sound, status and firmware are also there.
- **Вероятно:** the FAQ procedures all begin with the panel activation, so activation is needed before app control. The page does **not** say whether it persists after a programme ends, after standby, or after power-off. (Only the first ~100k characters of the page were read; the page may describe a close sibling model — check the exact model name on it.)
- No remote "Power On" is documented. The machine is expected to be physically switched on.

## What Home Assistant / our adapter see (real entities, read-only)
- sensors: status (Standby / Paused / Running / Delayed start / Completed / Clean … Completed / **Off**), run status, door state, fault, time left;
- selects: programme, temperature, spin speed, drying level, reservation (delay) status;
- number: reservation time left (0–2880 min; meaning **Требует проверки**);
- buttons: **start**, **pause**, **stop**; **no power-on entity**.

## Answers to the questions
1. **Manufacturer limitation?** Yes, a by-design gate: remote control must be enabled on the panel. **Подтверждено.**
2. **Firmware limitation?** Not separately provable; the gate above is implemented in firmware. **Вероятно.**
3. **Xiaomi Home API limitation?** The same MIoT actions the Xiaomi Home app uses (start/pause/stop) are exposed to Home Assistant, so no extra API barrier is known. **Вероятно.**
4. **Home Assistant integration limitation?** Entities for start/pause/stop and settings exist, so the integration does not hide them. When the machine is Off or remote control is not armed, commands are expected to be rejected by the device. **Вероятно.**
5. **Missing in our adapter?** No: start/pause/stop and settings are implemented but intentionally disabled until the owner enables them (Settings → Real commands) and approves physical tests. "Off" is shown with an instruction to press the machine's button because there is no Power On.

## Open questions to verify physically (Oleg, machine attended)
1. Hold Steam + High Temp: does the Remote Control icon light? Does HA status change from Off/Standby?
2. Does the permission survive: after a programme finishes? after standby? after power-off and on? after the door is opened?
3. With the icon lit, do HA/Smart Home selects (programme, temperature, spin) change on the machine?
4. With the icon off, are the same changes rejected (which error/state)?
5. Is a delayed start possible: set reservation time, then start; what does the "reservation time left" number mean (minutes until start vs. until end)?
6. Does Pause/Stop work only while running? (rules already coded)
Test with an **empty machine**, water and drain connected, door closed, Child Lock off, and only after separate approval of any real Start.

## Recommendation on further automation
- Remote **preparation and start after a physical activation** looks feasible; **fully unattended** start (from Off, nobody at the machine) is **not** supported by the manufacturer's design.
- Worth building: a guided "ready to start" flow (check door, fault, state) and delayed start, **after** questions 1–5 are answered. Do not automate starts before that. Never bypass the remote-control protection.
