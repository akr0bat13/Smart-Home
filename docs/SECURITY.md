# Security checks (v0.2)

| Area | Result |
|---|---|
| Cookies | `__Host-sh_session`, HttpOnly, Secure, SameSite=Lax, Path=/ in production (test) |
| CSRF | Origin must match Host for state-changing requests with a session cookie (test) |
| Sessions | 14-day expiry (test), revoked on logout, block, access revoke, password change/reset (tests) |
| Invitations | one-time; reuse and unknown tokens rejected (tests) |
| Bootstrap | closed once any user exists (test) |
| Escalation | no self-edit, no granting what you lack, no equal/higher roles (tests) |
| Unauthenticated API | members/audit/integrations/invitations/settings → 401 (test). Found and fixed: audit and integrations were reachable by the anonymous demo visitor |
| Isolation | demo sandbox per visitor/session; Demo and Live separate; Live locked (tests) |
| Automations / quick actions | cannot reach devices or security the caller lacks (tests) |
| WebSocket / push | none exist: the app uses authenticated REST polling only, so no side channel. Any future channel must reuse `authenticate` + `filterSnapshot` |
| Siren, security, cameras | real control disabled: adapter is read-only; demo only |

## MFA plan (not implemented)
1. TOTP (RFC 6238) via `otplib`, secret encrypted with the Vault in `users.mfa_secret_enc` (column exists).
2. Enrol in My Profile: QR + confirm code; 10 single-use recovery codes (hashed).
3. Login step 2 after the password; sessions record `mfa_at`.
4. Required for Owner/Admin and for security.arm/disarm, siren, integrations.manage (step-up within 15 min).
5. Owner break-glass CLI also resets MFA. Passkeys (WebAuthn) as a later option.
