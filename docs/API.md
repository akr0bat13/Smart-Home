# API (v0.1, demo)

All writes return the full snapshot, so every screen stays consistent. Inputs are validated with zod (400 on error).

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | Railway health check |
| GET | `/api/meta` | version, mode |
| GET | `/api/snapshot` | whole home state (devices, rooms, energy, weather, automations, notifications, events, integrations) |
| GET | `/api/auth/session` | placeholder for future Live auth (`authenticated: false`) |
| POST | `/api/mode` | `{mode:'live'}` is always refused with 403 |
| POST | `/api/devices/:id/commands` | typed command (see `commandSchema` in `packages/shared`) |
| PATCH | `/api/devices/:id` | `{roomId}` move device |
| POST/PATCH/DELETE | `/api/rooms[/:id]` | add, rename, delete (only empty) rooms |
| POST | `/api/home/mode` | `{mode:'home'|'away'|'night'}` |
| POST | `/api/quick-actions/:id/run` | `lights_off`, `ac_off`, `home`, `away`, `night` |
| PATCH | `/api/automations/:id` | `{enabled}` |
| POST | `/api/automations/:id/run` | manual scenarios only |
| POST | `/api/notifications/read` | mark all read |
| POST | `/api/demo/reset` | restore seed data |

Errors: `unsupported` 400, `not_connected`/`invalid_state` 409, `rate_limited` 429. Rate limit 300 req/min per IP.
Demo state is shared by all visitors and lives in memory (resets on restart).
