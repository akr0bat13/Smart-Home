# Home Assistant gateway (Railway service `homeassistant`)
Integration gateway only: the Smart Home app stays the single UI. HA talks to TCL, Xiaomi, Tuya through their integrations.
- Volume mounted at `/config`; first start seeds `configuration.yaml`.
- Public HTTPS domain is needed for the owner's sign-in and Xiaomi OAuth; protect the HA owner account with a strong password and MFA.
- The Smart Home backend reaches HA over the private network (`homeassistant.railway.internal:8123`) with a long-lived token kept in Railway Variables.

## Configuration profiles (`HA_CONFIG_PROFILE`)
- `default` (also when unset): `default_config`, the original setup.
- `minimal`: gateway-only component list, recorder with one day of history, warning-level logs. Measured on a local HA 2026.12.3: 332 MB to 246 MB RSS before integrations are added.
- `start.sh` copies the profile over `/config/configuration.yaml` and keeps the old file as `configuration.yaml.prev`. Roll back by setting the variable to `default` and redeploying.
- Before the first switch: download an HA backup (Settings, System, Backups, with a password) and keep it outside GitHub.
