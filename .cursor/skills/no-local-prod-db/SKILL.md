---
name: no-local-prod-db
description: >-
  Hard gate: do NOT connect to the production database from this local machine /
  this workspace (Neon/Postgres prod will always be inaccessible / timeout).
  Prefer diagnosing via Vercel CLI log pull when VERCEL_TOKEN (or session token)
  is available. Use when diagnosing prod issues, Prisma timeouts, Neon
  connection failures, scripts/tmp-*-diagnose.mjs, CONFIRM_PROD, local builds
  hitting prod DATABASE_URL, or any urge to query production Postgres from the
  OfficeTracker workspace.
---

# No local production database

do NOT connect to the production database from this local machine / this workspace (Neon/Postgres prod will always be inaccessible / timeout). Prefer diagnosing via Vercel CLI log pull when VERCEL_TOKEN (or session token) is available.

## Hard rules

1. **Never** open a Prisma / `pg` / Neon HTTP client against **production** `DATABASE_URL` from this workspace (interactive shell, diagnose scripts, `npm run build` prerender, one-off `node`/`mjs`).
2. **Do not invent DB tunnels** (SSH, Cloudflare, bastion, VPN workarounds) or keep retrying prod Prisma from local after timeouts.
3. Treat pool/timeout errors against Neon prod as **expected local inaccessibility**, not a flaky network bug to hammer.
4. `scripts/tmp-*-diagnose.mjs` (and anything gated by `CONFIRM_PROD=yes`) that hit prod **will fail** the same way - do not run them expecting a live prod connection from here.

## Prefer: Vercel CLI logs

When `VERCEL_TOKEN` (or an active Vercel CLI session token) is in the PowerShell session:

```powershell
npx vercel logs
npx vercel inspect <url> --logs --token $env:VERCEL_TOKEN
```

Use Hobby/Enterprise project URLs from the **office-tracker** skill. Set token session-only; never commit it.

If the token is missing, say so and stop - do not fall back to local prod DB access.

## Allowed locally

- Local / Hobby **dev** Postgres via `.env.local` when that URL is clearly non-prod
- Unit/integration tests that mock DB or use a dedicated test database
- Reading code, fixtures, and prior diagnose **outputs** already on disk (do not re-run prod hits)
- Vercel deploy/inspect/logs with `VERCEL_TOKEN` as documented in **office-tracker**

## Stop signals

| Symptom | Action |
|---|---|
| Prisma `connection pool` / `timeout expired` to Neon during local build or script | Stop; do not retry prod; use Vercel logs |
| User asks to "check prod DB" / run `CONFIRM_PROD=yes` diagnose from this machine | Refuse local prod connect; offer Vercel log pull instead |
| Urge to tunnel or "just try once more" | Do not invent DB tunnels or keep retrying prod Prisma from local |
