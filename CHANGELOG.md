# Changelog

## 0.2.0 (unreleased)
- Invite-only accounts, argon2id passwords, server-side sessions, lockout and rate limits.
- RBAC: roles Owner/Admin/Family/Guest/Viewer + per-user grants/denies + room/device scope, enforced on the backend.
- PostgreSQL (PGlite fallback) with migrations; demo state isolated per visitor/session.
- Settings: My Profile, Members, Roles, Sessions, Invitations, Activity Log.
- LifeSmart: read-only adapter scaffold, encrypted credential storage (no real calls yet; Live stays locked).

## 0.1.0 (unreleased)
- Monorepo: `apps/web` (React + Vite PWA), `apps/api` (Fastify), `packages/shared` (types, zod schemas).
- Demo home: lights, 3 ACs, door sensor, cameras, irrigation, fridge, washer, energy, weather, automations.
- Adapter contract with a working DemoAdapter; LifeSmart, TCL, Xiaomi, Tuya, SolarCloud, Home Assistant are "not connected" stubs.
- Responsive UI (bottom tabs / sidebar), light and dark themes, Russian and English.
- PWA: manifest, icons, service worker, offline "stale" state.
- One Railway service serving API and web.
