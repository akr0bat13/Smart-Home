# Smart Home

One app for a home with devices from several ecosystems (LifeSmart, TCL, Daikin, Tuya, Xiaomi, solar inverter).
**v0.1 is a demo prototype**: all data is simulated, no vendor accounts are connected, and no command can reach a real device.

## Structure
- `apps/web` – React + TypeScript + Vite PWA, feature-sliced (`app`, `pages`, `widgets`, `entities`, `shared`).
- `apps/api` – Fastify + TypeScript. `adapters/` (integration contract, DemoAdapter, not-connected stubs), `domain/` (seed, energy, time), `store.ts` (in-memory demo home and simulation), `app.ts` (routes and validation).
- `packages/shared` – device model, command schemas (zod) shared by both apps.
- In production one Railway service runs the API and serves the built web app on the same domain.

## Run locally (Node 22, pnpm 10)
```
pnpm install
pnpm dev          # api :3000, web :5173 (proxies /api)
pnpm check        # lint + typecheck + tests + build
pnpm build && pnpm start   # production mode on :3000
```
Browser smoke test (needs Chrome): `BASE_URL=http://localhost:3000 SHOTS=./shots node scripts/browser-check.mjs`.

## Config
See `.env.example`. Secrets belong only in Railway Variables, never in git.

## Deploy
Railway builds with `railway.json` (`pnpm build`, start `pnpm start`, health check `/api/health`). `develop` deploys to the test environment, `main` to production.

## Docs
[API](docs/API.md) · [Changelog](CHANGELOG.md). Product docs live in Notion.

## v0.2 — accounts and access
Env (Railway Variables only): `DATABASE_URL` (Postgres; otherwise in-memory PGlite), `BOOTSTRAP_TOKEN` (one-time, creates the first Owner at `/setup`), `ENCRYPTION_KEY` (32 bytes base64, encrypts vendor credentials). Accounts are invite-only. `pnpm check` runs lint, typecheck, tests, build.
