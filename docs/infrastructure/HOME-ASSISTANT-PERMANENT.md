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

---
## Update 21.12.2026: measured resources, backup options, recovery, temporary access
**Decision recorded:** the owner chose to keep HA running after the 48 h test and not to keep a public domain. The domain is still attached (Railway asked for a confirmation that did not arrive); to be removed after the owner's explicit OK once private access is verified.

**Measured since 2026-12-20 12:30 (Railway metrics, service `homeassistant`):**
| Metric | Value |
|---|---|
| RAM (average / peak) | **≈ 776 MiB / ≈ 917 MiB** against a limit of **1 GB (≈ 954 MiB)** → peak is ~96 % of the limit. **Risk: out-of-memory restart.** |
| CPU (average) | very low (≈ 0.002 core) |
| Volume | ≈ 54 MiB used of 1000 MiB |
| Error log lines | 143 in ~23 h (not analysed line by line) |
Recommendation (needs approval because it changes cost): raise the memory limit to 1.5–2 GB, or slim down HA (disable unused default integrations in `configuration.yaml`). Cost impact is small but not measured; Railway gives no per-service cost split.

**Backups without Railway Pro (options; none created):**
1. **HA built-in backup** (Settings → System → Backups), password-protected, downloaded by the owner to his Mac monthly and after every integration change. Free, manual.
2. **Scheduled HA backup + download by our backend** (backend calls HA's backup API with the existing token and stores the archive outside the repo). Needs a storage decision (database blob ~50 MB per copy is possible but bloats PostgreSQL; an external store needs approval). **Never in GitHub** (the archive holds tokens).
3. **Railway volume backups** (`create-service-backup`): whether the Hobby plan allows them / what they cost was **not verified**; ask before enabling.
4. Keep a written **re-setup checklist** (below) so that even without a backup recovery takes ~30 minutes.

**What must be preserved:** `/config/.storage` (auth, integrations, tokens, entity registry), `configuration.yaml`, `custom_components` (rebuilt from the repo), HA database (optional). Not needed: logs, `.cloud`.

**Recovery if the volume is lost.** (1) Redeploy HA from the repo (seeds `configuration.yaml` and Xiaomi component into a new volume). (2) Create the HA owner account. (3) Re-add Xiaomi Home (OAuth, Singapore region, same account), Tuya (QR), Open-Meteo. (4) Create the `smart-home-integration` user and a **new long-lived token**; set `HA_TOKEN` in Railway (the owner does it; never in chat). (5) Check `/api/integrations/homeassistant/entities`: entity ids may change; adjust mapping only if needed. Smart Home data (PostgreSQL) is unaffected.

**Temporary secure access to the HA panel (to add integrations).** Preferred: temporarily generate a Railway domain for the HA service, sign in with the owner's strong password, finish the setup, **remove the domain immediately**. The first visitor of an unconfigured HA can claim ownership, so this is only done on an already-configured instance. Alternatives (more setup): Tailscale or a Railway TCP proxy are not recommended. Every temporary opening is announced to the owner first.

**Secrets rule.** Tokens are never printed to logs, chat or GitHub; backups contain tokens and are treated as secrets.
