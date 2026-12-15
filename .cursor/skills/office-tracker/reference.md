# Office Tracker reference

## Environment variables

| Variable | Purpose |
|---|---|
| `POSTGRES_PRISMA_URL` | Prisma Client (pooled). Auto from Vercel Storage; or set locally |
| `POSTGRES_URL_NON_POOLING` | Migrations / `db push`. Auto from Vercel Storage; or set locally |
| `DATABASE_URL` | Legacy local alias, resolved to `POSTGRES_*` at runtime |
| `DATABASE_URL_*` | Misconfigured Storage prefix vars, auto-mapped; reconnect Storage with no prefix |
| `AUTH_SECRET` | Session JWT (32+ chars). Dev and prod keep separate values |
| `NEXT_PUBLIC_APP_URL` | Public URL for install commands and agent |
| `DEFAULT_OFFICE_SSIDS` | Curated office SSIDs (`OfficeConnect`, `ExternalConnect`, `pwcglb.com`). Admin may add extras; missing curated names are merged back on read/save. |
| `DEFAULT_HEARTBEAT_INTERVAL_MINUTES` | Seed value for a new AppConfig (default 5, range 2-60); admin manages the stored value |
| `ADMIN_EMAIL` | Promote user to admin on seed |
| `BREAKGLASS_EMAIL` | Recovery admin email (with password) |
| `BREAKGLASS_PASSWORD` | Recovery admin password |
| `ALLOW_REGISTRATION` | `"false"` disables legacy `/register` only. OTP self-registration uses `allowOtpSelfRegistration` in AppConfig (default on). |
| `AGENT_INSTALL_PATH` | Optional full path to `agent/` for local dev install copy |
| `CRON_SECRET` | Bearer secret that `/api/cron/*` requires. Unset returns 503 (so dev, where it is not set, never runs crons) |
| `DISABLE_CRON_JOBS` | `true` (dev) makes every scheduled and manual cron run skip with no `CronJobRun` row. Also blocks admin Run now. Do not set on prod |
| `POWER_AUTOMATE_WEBHOOK_URL` | Secret Power Automate HTTP trigger URL for outbound notifications (OTP, Teams alerts, planner digest) |
| `POWER_AUTOMATE_WEBHOOK_SECRET` | `X-Office-Pulse-Token` header secret. Required on Vercel; **env only** (not stored in the DB) |
| `PLANNER_ENABLED` | `true` turns on `/plan` and `/api/planner/*` (true on prod theta). Unset means they return 404 and planner notifications are off |
| `PLANNER_SCHEMA_ON_DEPLOY` | `true` runs `scripts/apply-planner-schema.mjs` during `npm run build` (additive, idempotent schema only) |
| `OFFICE_PRESENCE_URL` | Office Presence base URL for the offices sync. Default `https://office-presence-psi.vercel.app`. Must be https |
| `OFFICE_PRESENCE_EXPORT_SECRET` | Office Presence's `CRON_SECRET`, sent as a Bearer token. Unset means the sync reports not configured and makes no request. Set it in the Vercel dashboard, never in chat or a commit |
| `SCHEMA_AUTO_MIGRATE` | `false` on prod skips the startup `ALTER TABLE` block in `src/instrumentation.node.ts` (saves cold-start CPU). Unset on dev |
| `RUN_DB_SETUP_ON_DEPLOY` | `true` runs `prisma db push` and seed during the build (`scripts/setup-db-on-deploy.mjs`). Keep `false` on any project that shares the prod database (dev does) |
| `VERCEL_AUTOMATION_BYPASS_SECRET` | Enterprise only (sunset). Not used on Hobby |

## API routes

### Agent

| Route | Auth | Purpose |
|---|---|---|
| `POST /api/agent/sync` | Agent token + serial | Event sync: office enter/exit, Wi-Fi change, sleep/wake, target met, `health_ping`, tick upload on day rollover |
| `POST /api/heartbeat` | Agent token + serial | Legacy presence endpoint (older agents) |
| `GET /api/agent/config` | Bearer token | SSIDs, hours target, timezone, resolved target agent version |
| `GET /api/agent/download` | Session | Agent zip download |
| `GET /api/agent/files/[name]` | Agent caller (token or session) | Agent script files. A requested `version` is resolved against the caller's rollout target |
| `GET /api/agent/releases/[version]/files/[name]` | Agent caller | Immutable fleet-stable snapshot files (watchdog repair) |
| `POST /api/agent/lifecycle` | Agent token | Install/update lifecycle events |

### User (session)

| Route | Purpose |
|---|---|
| `GET /api/today` | Today's summary |
| `GET /api/today/sync-revision` | Cheap change check for Today refresh |
| `GET /api/user/day?day=YYYY-MM-DD` | Day detail for the Today calendar: hours, visited, met, first in/last out, visits, agent uptime, open requests. 400 for future days |
| `GET /api/user/reports`, `GET /api/user/reports/export` | Reports data and export |
| `GET /api/user/correction-requests` | The user's correction requests |
| `POST /api/visits` | Manual visit request. `mode: "markDays"` with `dayKeys` creates Mark day visited requests. Lands in the `manual_visit` queue |
| `POST /api/visits/check-in`, `POST /api/visits/check-out` | Quick check-in / check-out |
| `POST /api/visits/report` | Visit correction request (Ask admin, or Something else with `issueType = day:YYYY-MM-DD`). Lands in the `visit_correction` queue |
| `PATCH /api/visits/[id]/checkout` | User corrects an inferred checkout (no admin approval) |
| `POST /api/settings/install-command` | Relative install and update commands (run from extract folder) |
| `POST /api/settings/regenerate-token` | New agent token |
| `GET/POST /api/settings/base-office` | Planner base office |
| `POST /api/settings/office-request` | Request a new office (admin queue) |
| `POST /api/settings/in-app-notifications`, `POST /api/settings/in-app-notifications/[id]` | Header bell: clear all, dismiss one |

### Planner (session, needs `PLANNER_ENABLED=true`)

| Route | Purpose |
|---|---|
| `GET /api/planner/offices` | Active offices grouped by location |
| `GET/PUT/DELETE /api/planner/plans`, `POST /api/planner/plans/bulk`, `POST /api/planner/plans/skip` | Day plans, bulk set, skip a recurring day |
| `GET/PUT/DELETE /api/planner/recurring` | Go-to days (recurring rules) |
| `GET/PUT/DELETE /api/planner/today-office` | Today's office tag || `GET /api/planner/colleagues`, `GET/POST/DELETE /api/planner/follow` | Search colleagues (name or email, 2+ characters) and follow them |
| `GET/PUT/DELETE /api/planner/location-subscriptions` | Location subscriptions |
| `GET /api/planner/who-is-coming` | Next 7 days |
| `GET /api/planner/digest` | The user's digest |
| `GET/PATCH /api/planner/prefs` | Share my plans, Let colleagues follow me, digest and arrival alert toggles, digest channel |
| `GET/POST /api/planner/office-requests` | The user's office requests |

### Admin (`requireAdmin()`)

| Route | Purpose |
|---|---|
| `GET /api/admin/users` | All users status |
| `GET /api/admin/reports` | Chart data |
| `PATCH /api/admin/config` | Global SSIDs, hours, points target and start month, `plannerReleasedToAll`, intervals |
| `POST/PATCH/DELETE /api/admin/visits` | Correct visits |
| `DELETE /api/admin/devices/[id]` | Unbind laptop |
| `GET/POST/DELETE /api/admin/integration-keys` | Legacy webhook key list (the active secret is the env var) |
| `POST /api/admin/integration-keys/test` | Send a Power Automate test notification to the admin |
| `GET/PATCH /api/admin/agent-rollout` | Rollout mode, fleet-stable version, canary allowlist; promote to everyone (needs `confirmPromote`) |
| `GET /api/admin/agent-version-report` | Agent status for every laptop (current, needs update, unknown) |
| `GET /api/admin/cron`, `POST /api/admin/cron/[job]/run` | Cron list (top-level jobs only) and manual run |
| `GET/POST /api/admin/locations`, `PATCH/DELETE /api/admin/locations/[id]` | Locations and points per day |
| `POST /api/admin/offices`, `PATCH/DELETE /api/admin/offices/[id]` | Offices (a synced office allows only a city change) |
| `GET /api/admin/office-requests`, `/api/admin/office-requests/[id]` | Office request queue |
| `GET/POST /api/admin/planner-pilot-users`, `/api/admin/planner-pilot-users/[userId]` | Planner pilot list |
| `GET/POST /api/admin/users/[id]/base-office` | Admin sets a user's base office |
| `GET/POST /api/admin/offices-sync` | GET: sync status and last run. POST: Preview (`dryRun`) or Sync now (`force` overrides the guardrail). Not blocked by `DISABLE_CRON_JOBS` |
| `POST /api/admin/day-presence/recompute` | Recompute DailySummary from Visit history (run on Vercel, not against prod from local) |

### Cron (Bearer `CRON_SECRET`)

| Route | Schedule | Purpose |
|---|---|---|
| `GET /api/cron/agent-alerts` | `0 10 * * *` (15:30 IST) | Alert dispatch, then offices sync, then plan digest. Nested failures never fail the job |
| `GET /api/cron/purge-heartbeats` | `15 0 * * *` | Purge old heartbeats and activity ticks, rate-limit rows |
| `GET /api/cron/offices-sync` | none (runs inside agent-alerts) | Manual or scripted offices sync |
| `GET /api/cron/plan-digest` | none (runs inside agent-alerts) | Manual or scripted digest |

## Prisma models (high level)

Core:
- `User` - email, role, timezone, optional hoursTarget override
- `AgentToken` - bcrypt token hash, tokenPrefix lookup
- `AgentDevice` - serialNumber, lastSeenAt, `forceAgentUpdate` per user
- `IntegrationApiKey` - legacy bcrypt hash plus AES-256-GCM encrypted Power Automate secret (the live secret is `POWER_AUTOMATE_WEBHOOK_SECRET`)
- `AppConfig` - global hoursTarget, monthlyDaysTarget, officeSsids JSON, `monthlyPointsTarget`, `pointsStartMonthKey`, `plannerReleasedToAll`, rollout fields (`agentRolloutMode`, `agentFleetStableVersion`, `agentCanaryVersion`, `agentRolloutAllowlist`)
- `AgentReleaseArtifact` - fleet-stable agent file snapshots (version, fileName, sha256, content) written at promote time
- `Heartbeat` - ssid, inOffice, vpnGateway, recordedAt (legacy)
- `Visit` - startAt, endAt, source (wifi|manual), endSource
- `DailySummary`, `PresenceTransition`, `ActivityTick`, `AgentEvent`, `AgentApiHitDaily`, `AgentLifecycleEvent` - presence and agent diagnostics
- `ManualVisitRequest`, `VisitCorrectionRequest` (+ messages) - Corrections queues. Day corrections from Today use these
- `UserNotificationPrefs`, `InAppNotification` (header bell), `AlertDispatch`, `UserOutOfOffice`
- `CronJobRun` - last run per cron job name
- `AuditLog` - admin and system actions (including `offices_sync`, `agent_rollout_*`, `planner_pilot_*`)

Planner:
- `Location` - city, `pointsPerDay`, active
- `Office` - belongs to a Location. Optional Office Presence fields: `externalSource` (`office-presence`), `externalId`, `pointsPerDay` (overrides the location), `latitude`, `longitude`, `radiusMeters`, `addressLabel`, `syncedAt`. Unique on (`externalSource`, `externalId`)
- `OfficeRequest` - user request for a new office (admin queue)
- `UserBaseOffice` - base office with `effectiveFrom` day key and `setBy`
- `DayOfficeTag` - Today's office for one user and day
- `OfficePlan`, `RecurringPlanRule` - day plans and go-to days
- `PresenceSubscription`, `LocationSubscription` - follow colleagues and locations
- `PlannerPrefs` - shareMyPlans, allowFollowers, digestEnabled, arrivalAlerts, digestChannel
- `PlannerPilotUser` - pilot list for digests and arrival alerts until `plannerReleasedToAll`
- `PlanDigest` - stored evening digest per user and target day
- `ArrivalDispatch` - one arrival alert per follower, target, and day

## Agent local paths (show users in Settings)

- Install dir: `%LOCALAPPDATA%\OfficeTracker\`
- Task: `PwCOfficePulse` (watchdog task: `PwCOfficePulseWatchdog`)
- Startup: `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\PwC Office Pulse.lnk`
- Logs: `%LOCALAPPDATA%\OfficeTracker\logs\heartbeat.log` (search `[DIAG/`) and `logs\last-run-summary.txt` (plain English, start here)

## Pilot policy

Opt-in only. Colleagues on PwC laptops. Collect SSID + timestamps + serial only. Not HR/badge integration.

## Regression catalog

- Index: `tests/bugs/catalog.json`
- How to add: `tests/bugs/README.md`
- Run: `npm run test:bugs` (also pulled in by `npm test`)
- Agent laptop matrix (separate): `docs/agent-regression-matrix.md`

## Git commits / deploy

Hosting is Vercel Hobby (team `soumitra-pwc`). Enterprise CDTR is sunset. Recent deploying commits are authored `soumitrammandal-4446 <soumitra.m.mandal@pwc.com>`; older ones used `mitraxsou`. Check first:

```powershell
git log -5 --format='%an <%ae>'
```

Commit only when the user asks, with per-commit flags matching that identity:

```bash
git -c user.name="soumitrammandal-4446" -c user.email="soumitra.m.mandal@pwc.com" commit -m "your message"
```

- Never use `SoumitraPWC` or other authors for production pushes
- Do **not** permanently update `git config user.name` / `user.email` in this repo
- Older fallback identity: `mitraxsou` / `16998608+mitraxsou@users.noreply.github.com`
- Release is a merge of the feature branch (recently `planner-dev`) into `production`. Do not use the Oracle Ubuntu VM for this project
