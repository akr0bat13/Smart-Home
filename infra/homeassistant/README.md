# Home Assistant gateway (Railway service `homeassistant`)
Integration gateway only: the Smart Home app stays the single UI. HA talks to TCL, Xiaomi, Tuya through their integrations.
- Volume mounted at `/config`; first start seeds `configuration.yaml`.
- Public HTTPS domain is needed for the owner's sign-in and Xiaomi OAuth; protect the HA owner account with a strong password and MFA.
- The Smart Home backend reaches HA over the private network (`homeassistant.railway.internal:8123`) with a long-lived token kept in Railway Variables.
