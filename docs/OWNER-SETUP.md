# First Owner, backup and recovery

Secrets are created and pasted by the owner directly in Railway. Never send them to chat, Git or Notion.

## 1. First Owner
1. Railway → project `smart-home` → env `development` → service `app` → Variables.
2. Add `BOOTSTRAP_TOKEN` = a long random string (e.g. `openssl rand -base64 32`).
3. Add `ENCRYPTION_KEY` = `openssl rand -base64 32` (exactly 32 bytes in base64). Encrypts vendor credentials stored in the DB.
4. `DATABASE_URL` is already a reference to the Postgres service (private network `*.railway.internal`; no public port).
5. Redeploy, open `<app url>/setup`, enter the token, name, email, password (12+ chars).
6. **After the Owner exists `/setup` is permanently closed** (checked in the DB, not by the token). Then delete `BOOTSTRAP_TOKEN` in Railway.
7. More users: Settings → Invitations (one-time link, 7 days). No public registration.

## 2. Store ENCRYPTION_KEY safely
- Keep one copy in a password manager (separate from Railway). Do not commit it.
- Losing it does not lose accounts or rooms; it only makes saved vendor credentials unreadable (enter them again).
- Rotation: set the new key, re-enter vendor credentials. Old rows become unreadable by design.

## 3. Lost Owner password (break-glass)
No public endpoint exists. You need access to the Railway account:
1. Install the Railway CLI, `railway login`, `railway link` (project `smart-home`, env `development`, service `app`).
2. `railway ssh` then run: `node apps/api/dist/cli/owner-reset.js owner@example.com`
3. It prints `/reset?token=…` (valid 60 min, one use). Open it on the app URL and set a new password. All old sessions are revoked and the lockout is cleared.
The Owner cannot be blocked, deleted or demoted through the API, so the home always keeps an Owner.

## 4. Database backups
- Railway volume backups (scheduled/manual) are a Pro-plan feature; the Hobby plan has none.
- Until then: `pg_dump` over `railway run`/SSH with the internal URL, stored outside Git. Restore: `psql` into a fresh Postgres, then redeploy.
- Do not enable a public TCP proxy for the DB.
