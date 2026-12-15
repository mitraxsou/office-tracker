---
name: office-tracker
description: >-
  PwC Office Pulse pilot app (5-hour office tracking on PwC laptops). Covers
  Next.js/Vercel app, Windows agent, admin RBAC, Wi-Fi detection, security,
  deploy, and Vercel deploy failure verification. Use when developing, fixing,
  or extending Office Tracker / Office Pulse in this repo.
---

# PwC Office Pulse (Office Tracker)

Internal pilot: track **≥5 hours/day in office** on PwC laptops, with a default **8 office days per month** target. Product name in UI and agent: **PwC Office Pulse**.

## Architecture

```
Windows agent (canary or fleet-stable) -> POST /api/agent/sync (legacy /api/heartbeat)
      -> Next.js on Vercel Hobby -> Neon Postgres
Web (Today, Reports, Plan, Admin) <- session cookie; Admin /admin <- role=admin
Config: GET /api/agent/config (Bearer token) - SSIDs & hours target server-side only
Vercel cron: agent-alerts (daily) -> alerts, then offices sync, then plan digest; purge-heartbeats (daily)
Offices sync <- Office Presence offices-export; Power Automate -> Teams alerts, OTP, digest
```

- **Hosting:** Vercel **Hobby** (team `soumitra-pwc`) is the single active deploy path. Enterprise CDTR is sunset (reference only, see below). Do **not** use the Oracle Ubuntu VM for this project (workspace rule).
- **Local dev:** Postgres via `.env.local`, `npm run dev` → http://localhost:3000
- **Dev (Hobby):** `dev` → `office-tracker-dev` → https://office-tracker-dev.vercel.app
- **Prod (Hobby):** `production` → `office-tracker` → https://office-tracker-theta.vercel.app
- **Workflow:** feature branch (recently `planner-dev`) merged into `production` for release (for example merge `80f4327`); GitHub default branch is `dev`. Do not merge to `production` without user approval. See `docs/deploy-branches.md`
- **Sunset (reference only):** Enterprise CDTR `office-tracker-dev-9824` and `office-tracker-prod`, `.\scripts\sync-enterprise-env.ps1`, `.\scripts\setup-automation-bypass.ps1`. Do not deploy there.
- **Analytics:** Vercel Web Analytics is on the root layout (`@vercel/analytics`).
- **Do not** reuse `lsc-impact-analyser-dashboard` Vercel project or point dev at prod Postgres. (Dev currently shares the prod database for planner testing, with `RUN_DB_SETUP_ON_DEPLOY=false`; see `docs/deploy-branches.md`.)

### Crons (`vercel.json`, `src/lib/cron-jobs.ts`)

- Only two Vercel crons (Hobby allows daily): `agent-alerts` at `0 10 * * *` (15:30 IST) and `purge-heartbeats` at `15 0 * * *`.
- `agent-alerts` runs alert dispatch, then the Office Presence offices sync, then the plan digest. A failure in the nested steps never fails `agent-alerts`. `plan-digest` and `offices-sync` also exist as manual job names but are hidden from the admin settings list.
- `DISABLE_CRON_JOBS=true` (dev) skips every run, including admin Run now. There is no weekly office schedule sync cron.

### Agent rollout (canary and fleet-stable)

- `agent/version.txt` (1.5.42) is the canary. `AppConfig.agentRolloutMode` defaults to `allowlist`; the allowlist is an Admin multi-select of users. Non-allowlisted users are told `agentFleetStableVersion` (code default `1.5.24`; the live value is in AppConfig). Logic: `src/lib/agent-rollout.ts`, panel `AdminAgentRolloutPanel`, report `AdminAgentVersionReport` (paginated Agent status on Users & tokens).
- `PwCOfficePulseWatchdog` is an independent task (hourly and at logon) that repairs toward fleet-stable using `AgentReleaseArtifact` snapshots taken at promote time.
- Merging to `production` does not roll the agent out. Promote only with explicit user approval (see **agent-auto-update**).

## Office presence rules

| Counts as in-office | Does NOT count |
|---|---|
| Wi-Fi SSID **OfficeConnect**, **ExternalConnect**, or **pwcglb.com** (admin global allowlist) | GlobalProtect/VPN (always on at home and office) |
| Manual visit / quick check-in | Public IP, gateway name |
| Admin-corrected visits | Unknown SSID |

- Agent runs a local pulse about every **2 min** on disk (task `PwCOfficePulse`). It syncs immediately on office enter/exit, Wi-Fi change, sleep/wake, and target met; sends one `health_ping` per hour; uploads ticks on day rollover. The admin `heartbeatIntervalMinutes` (default 5, range 2-60) is the server-configured check-in interval; a sync gap **>15 min** (visit gap) ends a visit
- **Monthly office days:** any office presence that day counts (hours > 0, rounded to the minute). The **5h daily target** only drives hours met, remaining, and alerts. With points on (`pointsStartMonthKey`), the monthly target is points (default 8)
- Overnight visits split at **local midnight** and count both days
- A single `pwcglb.com` NetConnectionProfile reading is held (`pendingAnyOfficeSsid`) and accepted only on a matching sample within **10 min** (BUG-032)
- After a long sleep, office enter needs a live `netsh` SSID (BUG-031). Long-gap checkout uses the lid-close time (BUG-030). VPN/virtual adapters never count
- Timezone default: **Asia/Kolkata**
- `vpnGateway` in heartbeat is **diagnostic only**
- Day detail for the Today calendar: `src/lib/day-detail.ts`, `GET /api/user/day`, `src/components/dashboard/SelectedDayPanel.tsx`. Day correction requests go to `ManualVisitRequest` (Mark day visited, Add missed time) or `VisitCorrectionRequest` with `issueType = day:YYYY-MM-DD` (Something else)

## Windows agent (`agent/`)

**No admin required** by default. Install to `%LOCALAPPDATA%\OfficeTracker\`.

| File | Role |
|---|---|
| `install.ps1` | User-level install; optional `-RequireAdmin` for Program Files |
| `office-heartbeat.ps1` | SSID + serial + `POST /api/agent/sync` (events, health_ping, tick upload) |
| `watchdog/` | Independent `PwCOfficePulseWatchdog` task (hourly + logon) that repairs toward fleet-stable |
| `run-heartbeat.vbs` | Hidden runner (no PowerShell popup) |
| `uninstall.ps1` | Remove task, Startup shortcut, local files |
| `update.ps1` | Refresh scripts; task name **PwCOfficePulse** |

**Scheduled task:** `PwCOfficePulse` wakes every 2 min (local pulse on disk) and syncs on critical events (office enter/exit, Wi-Fi change, sleep/wake, target met), plus an hourly `health_ping` and a tick upload on day rollover; a Startup shortcut runs it at logon. Diagnostics: `%LOCALAPPDATA%\OfficeTracker\logs\last-run-summary.txt` (plain English) and `heartbeat.log` (`[DIAG/...]`).

**SSID detection order** (PwC laptops often block Location by admin):
1. `netsh wlan show interfaces` (actual WLAN SSID; prefer connected interface)
2. **`Get-NetConnectionProfile`** only when netsh has no valid SSID (may show captive portal domain like `pwcglb.com`, not the WLAN name `ExternalConnect`)
3. WMI fallback if needed

Normalize before send: strip ` (Unauthenticated)`, band suffixes (` 2`, ` 5`), and skip transient names like `Identifying...`.

**Identity on agent:** `token` + `serialNumber` (BIOS via `Get-CimInstance Win32_Bios`). Multiple laptops per user via `AgentDevice` table (auto-register, admin can remove).

**Install UX:** Users download agent zip from Settings (`GET /api/agent/download`, session required). **Copy install command** and **Copy update command** embed token + `NEXT_PUBLIC_APP_URL` with relative `.\install.ps1` / `.\update.ps1`. Commands must run from the extract folder (PowerShell, not cmd.exe). Downloads on PwC laptops is often `OneDrive - PwC\Downloads`; zip `PwCOfficePulse-agent` may nest `PwCOfficePulse`.

**Setup Int32 / corrupt `version.txt`:** If update fails with `Cannot convert value "000…" to type System.Int32`, dump and remove `%LOCALAPPDATA%\OfficeTracker\version.txt`, then re-paste the update command - see `docs/agent-setup-recovery.md`. Agent **1.5.2+** hardens version compare, removes script-level `param()` from `setup.ps1`, and uses `Invoke-AgentScriptBypass` so `$ApiUrl` / `$Token` are not nulled on fresh install.

**Auto-update hard gate (BUG-017):** The scheduled task runs `office-heartbeat.txt` via `Invoke-Expression`, not `-File .ps1`. Any `agent/` change that breaks `.txt` parse stops sync and further soft updates for the fleet. Follow the **agent-auto-update** skill: ASCII-only punctuation in agent scripts, `Publish-AgentScriptTxt` UTF-8 read/write, bump `agent/version.txt` with `$AgentScriptVersion`, run `tests/bugs/BUG-017-agent-iex-txt-must-parse.test.ts` before any publish.

**Soumitra-only soak (BUG-018):** Default is **no production/fleet agent publish**. Keep agent updates on Soumitra's laptop (`soumitra.m.mandal@pwc.com`, `%LOCALAPPDATA%\OfficeTracker` → theta) until soak confirms task + heartbeat + soft auto-update still work. Fleet rollout is opt-in later with explicit user approval. See **agent-auto-update** skill and `tests/bugs/BUG-018-soumitra-only-agent-soak.test.ts`.

## Roles

### User (`role=user`)
- `/dashboard` (Today), `/reports`, `/history`, `/settings`, `/help`, and `/plan` when `PLANNER_ENABLED=true`
- Settings: timezone, token, install/uninstall commands, base office (planner), read-only hours and monthly days targets, read-only registered laptops
- Cannot edit SSIDs, daily target, or device serials
- Quick **Check in** / **Check out** when auto-detect fails
- Click a day on the Today calendar (current month) for day stats and **Request a correction for this day** (needs admin approval)
- In-app alerts show in the header bell

### Admin (`role=admin`)
- `/admin` - all users, compliance charts, visit corrections, device removal
- `/admin/settings` - global hours target, monthly office days target, points target and start month, release planner to all, office SSIDs, agent rollout panel, cron jobs
- `/admin/locations` - locations, offices, points per day, office requests, planner pilot list, Office Presence Preview and Sync now
- `/admin/inbox`, `/admin/visit-reports` (corrections queues), `/admin/guide` (admin SOP), `/admin/audit`
- Audit log on admin actions

**Breakglass admin:** env vars `BREAKGLASS_EMAIL` + `BREAKGLASS_PASSWORD` only (not hardcoded in source). Local dev example in `.env.local`.

## Security (must preserve)

- Agent tokens: **bcrypt hashes** in DB; plain token shown once via short-lived cookie flow
- `/api/agent/sync` and legacy `/api/heartbeat`: rate limit, validate SSID/serial/timestamp length
- Cron routes (`/api/cron/*`) require the `CRON_SECRET` bearer
- `OFFICE_PRESENCE_EXPORT_SECRET` and `POWER_AUTOMATE_WEBHOOK_SECRET` are env only; never log or echo them
- `/api/agent/config`: **Bearer header only** (no token in query string)
- `/api/agent/download`: authenticated session required
- `install-command` must **not** silently regenerate tokens
- `ALLOW_REGISTRATION=false` in production
- Admin routes: `requireAdmin()` on all `/api/admin/*`
- Never commit `.env.local`, `*.db`, or secrets
- Security headers in `next.config.ts`

See [reference.md](reference.md) for env vars and API routes.

## UI / copy / code style

- PwC colors: orange `#FD5108`, dark `#1A1A1A` / `#2D2D2D`. For muted washes, accent rails, chips, buttons, light/dark alphas, and when not to invent hues, use the **pwc-colors** skill (`.cursor/skills/pwc-colors/SKILL.md`)
- **No em dash (U+2014) or en dash (U+2013)** anywhere in the repo. Follow the **no-em-dash** skill (`.cursor/skills/no-em-dash/SKILL.md`). Use ASCII hyphen (`-`), comma, colon, or parentheses instead.
- No ChatGPT tone ("seamlessly", "leverage", "robust")
- Direct internal IT voice; verb-first buttons ("Copy install command", "Check in")
- Do not tell users to enable Location when IT has disabled it; mention alternate SSID detection

## Key paths

| Area | Path |
|---|---|
| API routes | `src/app/api/` |
| Auth / breakglass | `src/lib/auth.ts`, `src/lib/breakglass.ts`, `src/lib/agent-auth.ts` |
| Agent sync logic | `src/app/api/agent/sync/route.ts`, `src/lib/heartbeat-service.ts`, `src/lib/visits.ts` |
| Day detail (Today calendar) | `src/lib/day-detail.ts`, `src/lib/day-detail-types.ts`, `src/app/api/user/day/route.ts`, `src/components/dashboard/SelectedDayPanel.tsx` |
| Planner | `src/lib/planner/*`, `src/app/plan/page.tsx`, `src/components/planner/*`, `src/app/api/planner/*` |
| Office Presence sync | `src/lib/planner/offices-sync.ts`, `src/components/AdminOfficePresenceSync.tsx`, `/api/admin/offices-sync`, `/api/cron/offices-sync` |
| Locations / offices admin | `src/app/admin/locations/page.tsx`, `src/components/AdminLocationsManager.tsx`, `src/lib/planner/office-service.ts` |
| Points | `src/lib/compliance-points.ts`, `src/lib/planner/office-points.ts` |
| Crons | `vercel.json`, `src/lib/cron-jobs.ts`, `src/app/api/cron/*` |
| Agent rollout | `src/lib/agent-rollout.ts`, `src/lib/agent-release-artifacts.ts`, `src/components/AdminAgentRolloutPanel.tsx`, `src/components/AdminAgentVersionReport.tsx` |
| In-app docs | `src/lib/admin-guide-content.ts` (/admin/guide), `src/components/HelpGuide.tsx` (/help), `src/components/help-nav.ts` |
| Admin reports | `src/lib/admin-reports.ts`, `src/components/AdminDashboard.tsx` |
| Agent branding | `src/lib/agent-branding.ts` |
| Schema | `prisma/schema.prisma` |
| Tests | `tests/visits.test.ts`, `tests/ssid.test.ts` |
| Bug / regression catalog | `tests/bugs/catalog.json` (`npm run test:bugs`) |

## Development checklist

Before calling work done:

1. `npm test` (includes `tests/bugs/`)
2. `npm run test:bugs` (regression catalog - run even if the change seems unrelated)
3. `npm run build`
4. Agent `-DryRun` shows SSID via NetConnectionProfile on PwC laptop
5. No PowerShell window flash (VBS task verified)
6. User vs admin permissions unchanged unless requested
7. Copy/install commands use `NEXT_PUBLIC_APP_URL`
8. **If `agent/` changed:** pass BUG-017 + BUG-018 policy tests. Do **not** publish to the fleet; soak on Soumitra's laptop first (fresh `START v…` in `heartbeat.log`, soft update still works). Never ship em dashes in agent scripts. See **agent-auto-update** skill.

## Regression catalog

Past incidents and core guards live under `tests/bugs/` (`catalog.json` + fixtures + Vitest).

- **When making any change** (related or not): run `npm run test:bugs` before calling work done.
- **Add a case:** see `tests/bugs/README.md` (catalog entry + failing-then-passing test + sanitized fixture).
- Agent laptop matrix (separate harness): `docs/agent-regression-matrix.md` / `npm run test:regression`.

## Git commits

Recent deploying commits (including the `planner-dev` work and release `80f4327`) are authored `soumitrammandal-4446 <soumitra.m.mandal@pwc.com>`. Older commits used `mitraxsou`. Before committing, confirm what recent commits use:

```powershell
git log -5 --format='%an <%ae>'
```

Then commit with per-commit flags that match that identity (do **not** permanently update `git config`):

```bash
git -c user.name="soumitrammandal-4446" -c user.email="soumitra.m.mandal@pwc.com" commit -m "your message"
```

- Do **not** auto-commit unless the user explicitly asks
- Never use `SoumitraPWC`, `soumitra-dan`, or other authors for pushes that should deploy
- If a Hobby deploy is blocked for the author, check the Vercel project's Git settings before changing identity; the `mitraxsou` noreply identity (`16998608+mitraxsou@users.noreply.github.com`) is the older working fallback

## Release flow (Hobby)

When the user says **deploy**, **commit and deploy**, or approves a release:

```powershell
git push origin planner-dev            # or the current feature branch
git checkout production
git pull origin production
git merge planner-dev                  # release merge; needs user approval
git push origin production             # auto-deploys office-tracker (Hobby)
git checkout planner-dev
```

Push to `dev` auto-deploys `office-tracker-dev`. Then run the **Vercel deploy failure loop** below until both are READY. Merging to `production` never rolls the agent out to the fleet (agent targeting is the canary gate).

## Enterprise deploy checklist (SUNSET, reference only)

Enterprise CDTR (`pwc-us-adv-cdtr`) is sunset. Do **not** deploy there. This section and the Enterprise IDs are kept only for reference if it is ever reactivated.

### 1. Git (Enterprise)

```powershell
git push origin dev
git checkout production
git pull origin production
git merge dev
git push origin production
git checkout dev
```

### 2. CLI deploy (git-triggered deploys were often BLOCKED on Enterprise)

Requires `VERCEL_TOKEN` in the PowerShell session (https://vercel.com/account/tokens, scoped to `pwc-us-adv-cdtr`).

```powershell
$env:NODE_TLS_REJECT_UNAUTHORIZED = "0"
$env:VERCEL_ORG_ID = "team_aibOHBi06MpPxWdFWRGDp9iK"
$env:VERCEL_TOKEN = "your-token"   # session only, never commit

# Dev (branch dev)
$env:VERCEL_PROJECT_ID = "prj_lhha3DVceqlTtU2A4HGdNaM32Sk6"
npx vercel deploy --prod --yes --token $env:VERCEL_TOKEN

# Prod (branch production)
$env:VERCEL_PROJECT_ID = "prj_N8idhB3WNItVngojCQAmOT5bsnSI"
npx vercel deploy --prod --yes --token $env:VERCEL_TOKEN
```

### 3. Verify (Enterprise, sunset)

| Environment | Project | URL |
|---|---|---|
| Dev | `office-tracker-dev-9824` | https://office-tracker-dev-9824.vercel.app |
| Prod | `office-tracker-prod` | https://office-tracker-prod.vercel.app |

### 4. Env sync (Enterprise, sunset)

- `.\scripts\sync-enterprise-env.ps1 -Profile dev|prod` copied env vars to Enterprise
- Script **never rotates** `AUTH_SECRET` when already set on Vercel (see `scripts/pull-enterprise-auth-secret.ps1`)

### Rules (current)

- Hobby `soumitra-pwc` is the active target. Do **not** deploy to Enterprise.
- Do **not** merge to `production` without user approval unless they asked to deploy prod
- Agent install commands on laptops use the Hobby prod `NEXT_PUBLIC_APP_URL` (https://office-tracker-theta.vercel.app)
- `prisma` provider **postgresql**; schema uses `POSTGRES_PRISMA_URL` + `POSTGRES_URL_NON_POOLING`

## Vercel deploy failure loop

Run this after any push/deploy, when the user reports a build failed, or before calling deploy **done**. Do not stop at the first failure; iterate until both environments are **READY** or you are blocked (missing user token or permission).

### 1. Check deployment status and logs

| Method | Command / location |
|---|---|
| GitHub (if `gh` linked) | `gh api repos/mitraxsou/office-tracker/deployments --jq '.[0] \| {state, environment, created_at}'` or check the repo Deployments tab |
| Vercel CLI (Hobby) | `npx vercel ls --token $env:VERCEL_TOKEN` |
| Vercel dashboard | Team **soumitra-pwc**, projects **office-tracker** (prod) and **office-tracker-dev** (dev) |
| Failed build logs | `npx vercel inspect <deployment-url> --logs --token $env:VERCEL_TOKEN` or Vercel API |

### 2. Active targets (Hobby; Enterprise sunset)

| Environment | Branch | Project | URL |
|---|---|---|---|
| Dev | `dev` | `office-tracker-dev` | https://office-tracker-dev.vercel.app |
| Prod | `production` | `office-tracker` | https://office-tracker-theta.vercel.app |

Git push to `dev` / `production` triggers Hobby auto-deploy. Commit with the identity in **Git commits** above (see also [reference.md](reference.md)).

### 3. Common failures in this repo

- **TypeScript / lint errors** during `next build` (fix locally, then `npm test` and `npm run build`)
- **Prerender DB access denied** on `/privacy` (local only without Neon; Vercel has Postgres)
- **Cron more than once per day** on Hobby (`vercel.json`; daily or weekly only)
- **Missing env vars** on Vercel (check Settings → Environment Variables per project)

### 4. Fix loop

1. Read the failed deployment log and identify the error.
2. Fix code in the repo.
3. `npm test` then `npm run build` locally when possible.
4. Commit with the per-commit identity from **Git commits** (only when the user asked to commit).
5. Push the feature branch, then merge and push `production` (or push `dev` and `production` as the user requested).
6. Recheck deployment status until **READY** on both dev and prod URLs (`/login` returns 200 or SSO redirect).

### 5. CLI redeploy when git deploy is stuck

Hobby team and project IDs (from `docs/deploy-branches.md`):

```powershell
$env:NODE_TLS_REJECT_UNAUTHORIZED = "0"
$env:VERCEL_ORG_ID = "team_3LPxagkp9owYBE8nVXkQAg7H"
$env:VERCEL_TOKEN = "your-token"   # session only, never commit

# Dev (branch dev)
$env:VERCEL_PROJECT_ID = "prj_8e1WU41N2AV7BIaKDydrmeQ6oL2x"
npx vercel deploy --prod --yes --token $env:VERCEL_TOKEN

# Prod (branch production)
$env:VERCEL_PROJECT_ID = "prj_Ay5vp88pkSDFYURvoX9zCip4k72c"
npx vercel deploy --prod --yes --token $env:VERCEL_TOKEN
```

Prefer git push when auto-deploy works; use CLI only when git-triggered deploys stall or stay in Error state.

## Common pitfalls

- **Empty dashboard:** agent not installed or no heartbeats yet; browser cannot see Wi-Fi
- **SSID none:** Location blocked; ensure NetConnectionProfile path in agent
- **CSS broken:** verify `globals.css` has `@import "tailwindcss"`, clear `.next`, restart dev server
- **401 on agent sync:** token regenerated without re-install; serial mismatch on wrong laptop
- **Planner 404:** `PLANNER_ENABLED` is not `true` on that Vercel project
- **Cron skipped on dev:** `DISABLE_CRON_JOBS=true` (expected). Admin Preview/Sync now on `/admin/locations` still works
- **Merged to production but fleet agent unchanged:** expected; agent rollout is gated by the canary allowlist
- **Vercel deploy fails immediately (Hobby):** cron expressions more frequent than once per day are rejected (`*/15 * * * *`, `0 * * * *`). Keep `vercel.json` crons daily or weekly.
- **Git review tools fail:** need at least one commit; use full codebase read for initial audit

## Additional resources

- Full env and API list: [reference.md](reference.md)
