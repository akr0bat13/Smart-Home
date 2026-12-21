# Home Assistant on Railway: status and plan for permanent operation

Checked 2026-12-21 (read-only Railway queries). The service was **not** changed or deleted.

## Facts
- Service `homeassistant` (environment `development`), source `infra/homeassistant` of this repo, status **SUCCESS**, 1 replica (sfo), limit 1 vCPU / 1 GB RAM, volume `/config` 1000 MB.
- **Public domain still exists:** `homeassistant-development.up.railway.app` → port 8123. Smart Home itself uses the **private network** address, so the public domain is not needed for operation.
- **Backups: none** (no volume backups, no schedules).
- Dependents: Xiaomi fridge and washer, Tuya valve state/battery, Open-Meteo weather; future TCL and LifeSmart.
- 48-hour test window (budget ≤ $1.50): started 2026-12-20 12:30, ends 2026-12-22 12:30 (Bangkok). Keeping it running afterwards needs your decision.

## Cost
Railway workspace "Oleg's Projects" (Hobby, 5 projects): usage $3.07 after 30.6% of the period, **projected $6.46** for the period (plan fee $5 includes $5 of usage; tax not included). Railway's API gives no per-service split, so the HA share is **not measured**; look at the Usage page grouped by service. Rule of thumb from the plan limits: an idle HA container is a small share of the total. A permanent setup would add backup storage only if backups are paid.

## What is lost if the volume is damaged
HA config and database, Xiaomi OAuth session, Tuya account link, Open-Meteo entry, the `smart-home-integration` user and its **long-lived token** (`HA_TOKEN` must be regenerated and set in Railway). Tuya Cloud project and our PostgreSQL data are not affected.

## Proposed permanent configuration (needs approval)
1. Keep one HA service; keep the volume.
2. Remove the **public domain** after the last setup that needs it (OAuth redirects); keep private networking only.
3. Backups: enable Railway volume backups (check price first) **and** a periodic HA backup file copied outside Railway (HA built-in backup, owner downloads it; ask before automating).
4. Pin the HA image version; update deliberately.
5. Run weekly: Smart Home's integration status screen shows HA availability; stale-data banners already exist in the UI.
6. If a home gateway is bought later (see LifeSmart research), HA can move home; Smart Home keeps `HA_URL` as the only coupling.
