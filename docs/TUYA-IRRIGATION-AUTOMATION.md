# Tuya sprinkler (category ggq): what each automation parameter does

Source: Tuya OpenAPI diagnostics of the real controller (specification, status, thing model) and the owner's physical tests. Tags: **Подтверждено** / **Вероятно** / **Требует проверки**.
The vendor does not document the exact behaviour of these flags; nothing below was invented, unconfirmed items are marked.

| DP | Meaning (from the specification) | Runs where | Weather source | Which schedules | Manual start | Conflict with Smart Home schedule | How a change is confirmed |
|---|---|---|---|---|---|---|---|
| `weather_switch` (bool, rw) | Tuya's weather-based skipping on/off. **Вероятно** | Tuya cloud + controller (needs internet) | Tuya's own weather service (not ours) | Tuya built-in schedules. **Вероятно** | Not known to affect it. **Требует проверки** | Not for our start path (we write `countdown_1` then `switch_1`); if the controller refused, our start would time out and the valve is closed again | Re-read status until the value matches |
| `weather_delay` (enum 24h/48h/72h/cancel, rw) | Postpone watering for N hours. **Подтверждено** (enum). Whether a delay is active is **not reported** | Controller/cloud | Not weather-driven: a manual postponement | Built-in schedules. **Вероятно** | **Требует проверки** whether a manual start is blocked | Same as above | Only "last set value" is shown; never presented as "active" |
| `switch_enabled` (bool, rw) | Named "smart irrigation" (智能灌溉). Exact effect **неизвестно**. Confirmed to be **not** the on/off switch of `normal_timer` | Unknown | Unknown | Unknown | Unknown | Unknown | Re-read status |
| `normal_timer` / `normal_timer2` (string ≤255, rw) | Built-in schedule in an offline hex protocol. Format **не подтверждён** (partial hypothesis only) | Controller itself (works without internet — **Подтверждено**) | None | The Tuya schedules | Independent | Yes: a Tuya schedule and a Smart Home schedule at the same time would both water → Smart Home never writes it; refuses a start while the valve is already open (no double run) | Not written |
| `countdown_1` (1–240 min, rw) | Duration of a manual run. **Подтверждено** | Controller timer (works offline) | — | Manual / our start | It is our start's duration | Written before every start | Read back before the valve opens |
| `countdown_left`, `use_time_1`, `work_state`, `water_current`, `water_total`, `one_current` (read-only) | Remaining minutes, last run seconds, state, flow, counter, last volume. **Подтверждено** | Controller | — | — | — | — | Read |
| `child_lock`, `ration_current*`, `reset_switch`, `flow_unit_convert`, `battery_percentage`, `switch_time` | Present in the thing model; not used. **Требует проверки** | — | — | — | — | — | — |

## Decisions
- **Smart Home is the primary UI for automation** (schedules + weather rules on our server). Tuya's own functions are shown in a compact, collapsed block with honest "not confirmed" wording.
- Only one scheduler issues starts for Smart Home rules; Tuya native schedules are never created, changed or duplicated by us. If the owner also keeps Tuya schedules, overlapping runs are possible by design of the vendor; Smart Home skips its run when the valve is already open.
- Rain watch of a scheduled cycle survives a backend restart: the cycle's context is stored in PostgreSQL (`irrigation_schedule_runs.active_until`). The controller's countdown remains the independent protection against endless watering.
