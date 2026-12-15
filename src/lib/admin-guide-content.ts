import { AUDIT_ACTION_GUIDE, INTEGRATION_ALERT_TYPE_GUIDE, auditActionAnchorId } from "./audit-actions";

export type GuideBlock =
  | { type: "paragraph"; text: string }
  | { type: "list"; items: string[]; ordered?: boolean }
  | { type: "subheading"; text: string; id?: string }
  | { type: "diagram"; lines: string[] }
  | { type: "troubleshooting"; items: { problem: string; fix: string }[] }
  | { type: "links"; items: { href: string; label: string }[] }
  | {
      type: "definitions";
      items: { id: string; term: string; code: string; text: string }[];
    };

export type GuideSection = {
  id: string;
  title: string;
  blocks: GuideBlock[];
};

export const ADMIN_GUIDE_SECTIONS: GuideSection[] = [
  {
    id: "overview",
    title: "How the app works",
    blocks: [
      {
        type: "paragraph",
        text:
          "My Office Pulse tracks whether pilot users visit the office on enough days each month (default 8 days, or a points target once points are on) and how many hours they spend there against a daily target (default 5 hours). A Windows agent on each PwC laptop writes a local pulse about every 2 minutes and syncs to the server on office enter or exit, Wi-Fi change, sleep or wake, and when the daily target is met. It also sends one health ping per hour and uploads detailed activity ticks at day rollover. The agent runs either the canary build (allowlisted users) or the fleet-stable build (everyone else). The web app (Today, Reports, Plan, Admin) runs on Vercel Hobby and stores visits, compliance, planner data, and admin settings in Neon Postgres.",
      },
      {
        type: "diagram",
        lines: [
          "  Windows agent (canary or fleet-stable)",
          "       |  POST /api/agent/sync (legacy: /api/heartbeat)",
          "       v",
          "  Next.js app on Vercel Hobby  <-- session cookie --  Web (Today, Reports, Plan, Admin)",
          "       |        ^",
          "       v        |  Vercel cron: agent-alerts daily, purge-heartbeats daily",
          "  Neon Postgres",
          "       ^",
          "       |-- offices sync <-- Office Presence offices-export",
          "       |-- Power Automate: Teams alerts, OTP, planner digest",
          "  Agent config: GET /api/agent/config (Bearer token only)",
        ],
      },
      {
        type: "subheading",
        text: "Presence rules (server-side)",
      },
      {
        type: "list",
        items: [
          "Counts as in-office: Wi-Fi SSID matches the global allowlist (OfficeConnect, ExternalConnect, pwcglb.com, or admin-configured names), manual check-in, or admin-corrected visits.",
          "Does NOT count: VPN (GlobalProtect), home networks, unknown SSIDs. VPN never counts, including a VPN adapter that reports pwcglb.com.",
          "Monthly office days: any office presence on a day counts (hours greater than 0, rounded to the minute). The 5-hour daily target does not decide whether a day counts.",
          "The daily target only drives hours met, hours remaining, and the hours_met and under-target alerts.",
          "Overnight visits split at local midnight and count both days.",
          "A single pwcglb.com reading from the network profile is held by the agent and accepted only when a matching sample follows within 10 minutes (BUG-032).",
          "After a long sleep, office enter needs a live netsh SSID, not a stale name (BUG-031). Check-out after a long gap uses the time the lid was closed (BUG-030).",
          "Agent sync gap greater than the visit gap (default 15 minutes) ends the current visit.",
          "Default timezone: Asia/Kolkata. Users can request a timezone change; admins approve on the Corrections page.",
        ],
      },
      {
        type: "subheading",
        text: "Roles",
      },
      {
        type: "list",
        items: [
          "User: Today, Reports, Plan, Settings, Help. Cannot edit SSIDs or global targets.",
          "Admin: all /admin routes, global settings, user management, impersonation, audit log.",
          "Breakglass admin: env BREAKGLASS_EMAIL + BREAKGLASS_PASSWORD; recreated after a database reset.",
        ],
      },
      {
        type: "links",
        items: [
          { href: "/admin", label: "Admin reports" },
          { href: "/admin/settings", label: "Global settings" },
          { href: "/admin/locations", label: "Locations and offices" },
          { href: "/plan", label: "Office planner" },
          { href: "/help", label: "User help guide" },
        ],
      },
    ],
  },
  {
    id: "day-to-day",
    title: "Day-to-day admin checklist",
    blocks: [
      {
        type: "paragraph",
        text: "Use this as a standard operating procedure for routine pilot administration.",
      },
      {
        type: "subheading",
        text: "Daily (weekdays)",
      },
      {
        type: "list",
        ordered: true,
        items: [
          "Open Admin reports. Check summary cards: in-office now, attended today, met target %, stale exclusions.",
          "Review the Inbox for open user requests (visit corrections, manual visits, day correction requests from Today, timezone, profile, HR exemptions, laptop removal, office requests).",
          "Scan Agent follow-up panel for stale agents or users who need a nudge.",
          "Approve or deny pending requests on the Corrections page within 1 business day.",
          "Open office requests (Inbox kind Office request) are handled on Locations and offices. Add the office or reject with a note.",
          "On Locations and offices, check the Office Presence sync status: last run time, result, and any offices listed as Needs a city. Assign a city to each one.",
          "On Users & tokens, check the Agent status panel (needs update, unknown) and confirm the canary soak laptop is on the canary version.",
        ],
      },
      {
        type: "subheading",
        text: "Weekly",
      },
      {
        type: "list",
        ordered: true,
        items: [
          "Review org calendar view for the month. Spot patterns (low attendance days, stale agent clusters).",
          "Check Global settings cron jobs: agent-alerts and purge-heartbeats should show Working or a recent manual run. Offices sync and the plan digest run inside agent-alerts and are not listed separately.",
          "Open the planner pilot list on Locations and offices if you are still limiting digests and arrival alerts.",
          "Issue install tokens for new joiners or new laptops before they ask.",
          "Glance at Audit log for unexpected config changes or impersonation sessions.",
        ],
      },
      {
        type: "subheading",
        text: "Monthly",
      },
      {
        type: "list",
        ordered: true,
        items: [
          "Export compliance data from Reports if your pilot needs a snapshot.",
          "Review the Agent status panel on Users & tokens. A new agent build goes to the canary allowlist first. Promote it to everyone only after soak and with explicit approval (see Agent rollout).",
          "Review points settings (monthly points target, points start month) and the points per location before a month starts.",
          "Confirm legacy heartbeat retention and maintenance purges match your data policy.",
        ],
      },
      {
        type: "subheading",
        text: "Onboarding a new user",
      },
      {
        type: "list",
        ordered: true,
        items: [
          "Create user on Users & tokens (or confirm OTP self-registration is enabled).",
          "Issue one install token per laptop. Share the install command from Settings or copy from the user card.",
          "Confirm first agent sync within 24 hours. If not, follow agent troubleshooting below.",
          "Set notification preferences and out-of-office if the user travels often.",
        ],
      },
    ],
  },
  {
    id: "reports",
    title: "Reports and compliance",
    blocks: [
      {
        type: "paragraph",
        text:
          "Admin reports (/admin) is the main compliance dashboard: charts, user table, org calendar, in-office-now panel, and agent follow-up.",
      },
      {
        type: "subheading",
        text: "What you can do",
      },
      {
        type: "list",
        items: [
          "Charts tab: hours trend, compliance trend, status donut. Filter by month or custom date range.",
          "Calendar tab: org-wide month view. Click a day for drill-down (who attended, met target, excluded).",
          "User table: search, filter by compliance or agent health, sort columns, export CSV.",
          "Click a user row to open their detailed report (/admin/reports/users/[id]).",
          "In-office now: live list of users currently counted in office.",
          "Agent follow-up: users with stale agents or other follow-up flags.",
        ],
      },
      {
        type: "subheading",
        text: "Stale and out-of-office exclusions",
      },
      {
        type: "list",
        items: [
          "Stale agent: no agent sync or activity for longer than agent health grace (default 24 hours) and user is not on OOO. Excluded from daily compliance % on that day.",
          "Out of office: user or admin marked OOO for that day. Excluded from compliance denominator.",
          "No visit: user had no office presence that day. Counted as not met, not excluded.",
          "Weekends: shown on calendar but typically not counted toward monthly office-days unless configured otherwise in reporting logic.",
        ],
      },
      {
        type: "troubleshooting",
        items: [
          {
            problem: "Charts show zero users or empty data",
            fix: "Confirm users exist and have bound devices. Check month filter. Refresh the page. If production, verify DATABASE_URL / POSTGRES env on Vercel.",
          },
          {
            problem: "Compliance % looks wrong for one day",
            fix: "Open day drill-down. Check excludedStale and excludedOoo counts. Verify agent grace hours and OOO dates on the user profile.",
          },
          {
            problem: "User shows in office but hours are low",
            fix: "Visit may have started recently or gap ended a visit early. Check History on user report. Consider a visit correction if Wi-Fi detection failed.",
          },
          {
            problem: "Calendar day drill-down will not load",
            fix: "Pick a weekday in the selected month. Check browser console for API errors. Retry after session refresh.",
          },
        ],
      },
      {
        type: "links",
        items: [{ href: "/admin", label: "Open Admin reports" }],
      },
    ],
  },
  {
    id: "users",
    title: "Users and tokens",
    blocks: [
      {
        type: "paragraph",
        text:
          "Users & tokens (/admin/users) is where you create pilot accounts, issue install tokens, manage laptops, reset passwords, impersonate users, and send notifications.",
      },
      {
        type: "subheading",
        text: "Create and manage users",
      },
      {
        type: "list",
        items: [
          "Create user: email, optional name, role (user or admin). Admin-created users appear as Admin-created in the list.",
          "OTP self-registration: on by default in Global settings. First OTP verify creates the account and issues an install token.",
          "When OTP self-registration is off, colleagues use Request an account on the login page; approve under Admin → Account requests.",
          "Search and paginate the user list. Filter to OTP self-registered only.",
          "Bulk actions: select users for bulk token issue or other batch operations where available.",
          "Edit user: open the edit modal to change name, email, role, or per-user hours override.",
        ],
      },
      {
        type: "subheading",
        text: "Install tokens",
      },
      {
        type: "list",
        items: [
          "One token per laptop install. Status: pending (unused), bound (linked to serial), expired (TTL passed).",
          "Plain token is shown once when created. User copies install command from Settings.",
          "Regenerating a token invalidates the old one. User must re-run install on that laptop.",
          "Pending token TTL is set globally (default from config). Expired tokens cannot bind.",
          "Max laptops per user is enforced globally.",
        ],
      },
      {
        type: "subheading",
        text: "Devices and agent version",
      },
      {
        type: "list",
        items: [
          "Each bound laptop shows serial, last seen, agent script version, stale flag.",
          "Force agent update on one device, or use Push agent update to all devices in Global settings pilot controls.",
          "Remove device: admin can remove directly, or approve a user removal request on Corrections.",
        ],
      },
      {
        type: "subheading",
        text: "Impersonate (View as user)",
      },
      {
        type: "list",
        items: [
          "From a user report or the impersonate picker in the top nav, start View as user.",
          "You see the dashboard as that user. An orange banner shows impersonation is active.",
          "End impersonation from the banner. Actions are logged as impersonate_start / impersonate_end in Audit.",
          "Cannot impersonate yourself or the breakglass account.",
        ],
      },
      {
        type: "subheading",
        text: "Per-user admin tools",
      },
      {
        type: "list",
        items: [
          "Reset password: issues a temporary password; user must change it on next login.",
          "Notifications and OOO: custom Teams/in-app message, out-of-office days, agent grace extension, alert channel prefs.",
          "Visit manager: add, edit, or delete visits on the user report.",
          "Log HR exemption: admin can log month or day exemptions without a user notification.",
        ],
      },
      {
        type: "troubleshooting",
        items: [
          {
            problem: "User cannot install agent (401 on sync)",
            fix: "Token regenerated without re-install, wrong laptop serial, or expired pending token. Issue a new token and have user re-run install command from extracted zip folder in PowerShell.",
          },
          {
            problem: "Token shows bound but no agent activity",
            fix: "Scheduled task PwCOfficePulse may be missing. User should run install.ps1 again or check Task Scheduler. Verify NEXT_PUBLIC_APP_URL in production matches Vercel URL.",
          },
          {
            problem: "Cannot create more tokens (device limit)",
            fix: "Raise max laptops per user in Global settings, or remove an old device first.",
          },
          {
            problem: "OTP login works but user not in list",
            fix: "OTP self-registration may be off in Global settings. Turn it on or create the user manually.",
          },
        ],
      },
      {
        type: "links",
        items: [{ href: "/admin/users", label: "Open Users & tokens" }],
      },
    ],
  },
  {
    id: "inbox",
    title: "Admin inbox",
    blocks: [
      {
        type: "paragraph",
        text:
          "The Inbox (/admin/inbox) aggregates all open user requests in one queue. Each item links to the matching section on the Corrections page.",
      },
      {
        type: "subheading",
        text: "Request types",
      },
      {
        type: "list",
        items: [
          "Visit correction: user disputes hours or missing visit. Review message, approve with edit, or deny. This includes Something else requests from a day on Today (the message starts with the date).",
          "Manual visit: user asks to add office time or mark a day visited, from History or from a day on Today. Approve to create the visit.",
          "Office request: user asks for an office that is not listed in the planner. Handled on Locations and offices, not on Corrections.",
          "Timezone change: user requests a new IANA timezone. Approve to apply or deny.",
          "Token regenerate: anyone on Settings (including admins replacing their own token) must request first. Approve revokes the old token; the user must paste the new reinstall command from Settings. Admins helping another user can still reissue from that user's report.",
          "Profile change: user requests name or email update. Approve or deny.",
          "HR exemption: user notifies admin they have HR approval for a month or day. Log the exemption after verification (unless auto-log is on).",
          "Laptop removal: user wants a device de-registered. Approve removes device and frees a token slot.",
        ],
      },
      {
        type: "subheading",
        text: "SOP",
      },
      {
        type: "list",
        ordered: true,
        items: [
          "Triage inbox daily. Sort is newest first.",
          "Click Review to jump to the request type on Corrections.",
          "For visit corrections, verify against user history and agent activity before approving.",
          "For profile changes, confirm identity out of band if email is changing.",
          "Empty inbox is normal when the pilot is quiet.",
        ],
      },
      {
        type: "troubleshooting",
        items: [
          {
            problem: "Request stuck in inbox after action",
            fix: "Refresh the page. Confirm approve/deny succeeded (no error toast). Check Audit for the action. Open request may still show if status did not update.",
          },
          {
            problem: "User says they submitted but nothing in inbox",
            fix: "They may have closed the form without submit. Check Corrections page filters. Verify they are logged in as the correct account.",
          },
        ],
      },
      {
        type: "links",
        items: [
          { href: "/admin/inbox", label: "Open Inbox" },
          { href: "/admin/visit-reports", label: "Open Corrections" },
          { href: "/admin/locations", label: "Open Locations and offices" },
        ],
      },
    ],
  },
  {
    id: "corrections",
    title: "Corrections and user requests",
    blocks: [
      {
        type: "paragraph",
        text:
          "The Corrections page (/admin/visit-reports) hosts all approval queues. Sections are anchored: admin_contact, manual_visit, timezone_change, agent_token_regenerate, profile_change, compliance_exemption, device_removal, visit_correction.",
      },
      {
        type: "subheading",
        text: "Manual visit requests",
      },
      {
        type: "list",
        items: [
          "Users submit manual check-ins and past visits from the dashboard. Nothing counts until approved.",
          "Approve to create the visit record. Reject with an optional note if the request is invalid.",
          "Admins can still add visits instantly from the user report without a request.",
        ],
      },
      {
        type: "subheading",
        text: "Day correction requests from Today",
      },
      {
        type: "list",
        items: [
          "On Today, a user clicks a day on the desk-clock calendar (current month only) and uses Request a correction for this day. Older days go through Reports.",
          "Mark day visited: lands in the Manual visit queue (manual_visit) as a visit of the daily-target length starting at the user's office start time. Offered only when the day has no office time. Approve to count the day.",
          "Add missed time: lands in the Manual visit queue with the check-in and check-out the user entered, in their timezone.",
          "Something else: lands in the Visit corrections queue (visit_correction) as free text, prefixed with the date.",
          "The user sees the pending request on that day. Visit rows on the day also have Ask admin (visit correction) and Update checkout, which the user applies to an estimated checkout without admin approval.",
        ],
      },
      {
        type: "subheading",
        text: "Visit corrections",
      },
      {
        type: "list",
        items: [
          "Users submit from History when auto-tracking missed office time.",
          "Admin can approve with adjusted times, deny with optional note, or fix visits directly on the user report without a request.",
          "Approved corrections update visit records and compliance for that day.",
        ],
      },
      {
        type: "subheading",
        text: "Other queues",
      },
      {
        type: "list",
        items: [
          "Timezone: applies IANA timezone to future day boundaries for that user.",
          "Token regenerate: revokes the old laptop token and issues a replacement. Tell the user to copy the new command from Settings and run it, or the agent stays disconnected.",
          "Profile: updates name or email on approval.",
          "HR exemption: month-level or day-level exemption logged by admin after user notification.",
          "Device removal: unbinds serial; user can install again with a new token.",
        ],
      },
      {
        type: "troubleshooting",
        items: [
          {
            problem: "Approved correction but hours unchanged on dashboard",
            fix: "Hard refresh user dashboard. Confirm visit dates overlap the corrected day in user timezone. Check for overlapping visits.",
          },
          {
            problem: "Cannot log exemption",
            fix: "User may already have an active exemption logged. Check user report compliance section.",
          },
        ],
      },
      {
        type: "links",
        items: [{ href: "/admin/visit-reports", label: "Open Corrections" }],
      },
    ],
  },
  {
    id: "planner",
    title: "Office planner and points",
    blocks: [
      {
        type: "paragraph",
        text:
          "The office planner (/plan) lets users say which office they will be in and when, follow colleagues and locations, and see who is coming. It also adds an optional points-based monthly target. Admin setup is on Locations and offices (/admin/locations) and Global settings.",
      },
      {
        type: "subheading",
        text: "Switches and rollout",
      },
      {
        type: "list",
        items: [
          "PLANNER_ENABLED=true (Vercel env) turns on the Plan page and the /api/planner routes. It is true on prod. When it is not true, /plan and the planner API return 404.",
          "PLANNER_SCHEMA_ON_DEPLOY=true runs the additive, idempotent planner schema script during the build. It only adds tables and columns.",
          "Planner pilot list (Locations and offices): digests and arrival alerts go only to users on this list until Release planner to all users is on in Global settings. The Plan page itself is open to everyone while PLANNER_ENABLED is true.",
          "On dev, DISABLE_CRON_JOBS=true keeps the digest from running. See docs/deploy-branches.md, Planner dev environment.",
        ],
      },
      {
        type: "subheading",
        text: "Locations, offices, and points",
      },
      {
        type: "list",
        items: [
          "A location is a city (for example Pune). Each location has points per day. An office belongs to one location.",
          "Offices synced from Office Presence carry their own points per day. An office value replaces its location value. Name, points, and active state of a synced office are read-only here; only its city can be changed. Offices you add by hand take points from their location.",
          "A user's base office (Settings, Base office) is the default for plans, arrival alerts, and points. A change applies from the day it is made. An admin can also set it from the user record.",
          "Today's office (Today page) lets a user tag a different office for that day.",
          "Points month: set Points start month and Monthly points target in Global settings, Office planner. From that month the monthly target is points instead of days (default 8). Earlier months keep the days rule. Clear the month to keep days everywhere.",
          "A counted day earns the points of its office once. With several offices in one day the highest value counts. A counted day with no office is worth 1 point.",
          "Example: Pune 4 points per day means 2 days reach 8 points. Kolkata 1 point per day needs 8 days.",
        ],
      },
      {
        type: "subheading",
        text: "Office requests",
      },
      {
        type: "list",
        items: [
          "A user who cannot find their office uses Request a new office. It shows in the Inbox as Office request and on Locations and offices.",
          "Approve by adding the office under the right location, or reject with a note.",
        ],
      },
      {
        type: "subheading",
        text: "Follow, Who is coming, digest, and alerts",
      },
      {
        type: "list",
        items: [
          "Users follow colleagues and subscribe to locations on the Colleagues tab. Who is coming lists the next 7 days. People a user does not follow show by first name only.",
          "Digest: each evening, a summary of the next working day (Friday covers Monday) for the people and locations a user follows. Built from shared plans with fixed rules. It runs inside the agent-alerts cron and goes to the app, Teams, or both.",
          "Arrival alert: followers get an in-app alert when a followed colleague arrives in the office. Each follower is told once per day.",
          "Privacy: Share my plans off hides a user's plans from followers and location subscribers. Let colleagues follow me off blocks new follows and removes current followers. Users can turn off the digest and arrival alerts on the Digest tab.",
        ],
      },
      {
        type: "subheading",
        text: "SOP: set up a new month or location",
      },
      {
        type: "list",
        ordered: true,
        items: [
          "Run Preview, then Sync now, on Locations and offices (see Office Presence office sync) so offices and points are current.",
          "Assign a city to any office listed as Needs a city.",
          "Check points per day on each location.",
          "In Global settings, Office planner, confirm the points start month and the monthly points target.",
          "Handle open office requests in the Inbox.",
        ],
      },
      {
        type: "troubleshooting",
        items: [
          {
            problem: "Plan page returns 404",
            fix: "PLANNER_ENABLED is not true on that environment. Set it in Vercel and redeploy.",
          },
          {
            problem: "User never gets the evening digest",
            fix: "Check they are on the pilot list or that Release planner to all users is on. Check their digest setting and channel on the Digest tab. The digest runs once a day inside agent-alerts, and not at all when DISABLE_CRON_JOBS=true.",
          },
          {
            problem: "User cannot find their office in the picker",
            fix: "The office is not active or not synced yet. Run Sync now, or handle their office request.",
          },
          {
            problem: "Points month still shows 8 days",
            fix: "Points start month is empty or later than that month. Set it in Global settings, Office planner.",
          },
        ],
      },
      {
        type: "links",
        items: [
          { href: "/admin/locations", label: "Open Locations and offices" },
          { href: "/admin/settings", label: "Open Global settings" },
          { href: "/plan", label: "Open Plan" },
        ],
      },
    ],
  },
  {
    id: "offices-sync",
    title: "Office Presence office sync",
    blocks: [
      {
        type: "paragraph",
        text:
          "Office Presence is the source of truth for an office's name, position, radius, and points per day. My Office Pulse pulls its offices export into Locations and Offices, so planner offices and points stay current without hand edits.",
      },
      {
        type: "subheading",
        text: "How it runs",
      },
      {
        type: "list",
        items: [
          "Daily, inside the agent-alerts cron (15:30 IST), after the alerts and before the plan digest. A sync failure never fails agent-alerts.",
          "On demand: Preview and Sync now on Locations and offices (/admin/locations). These call /api/admin/offices-sync, are not blocked by DISABLE_CRON_JOBS, and write to the audit log as offices_sync (Preview writes nothing).",
          "Env: OFFICE_PRESENCE_URL (defaults to https://office-presence-psi.vercel.app) and OFFICE_PRESENCE_EXPORT_SECRET (Office Presence's CRON_SECRET). With no secret set the sync reports not configured and makes no request.",
        ],
      },
      {
        type: "subheading",
        text: "What a sync changes",
      },
      {
        type: "list",
        items: [
          "Creates offices that are new in Office Presence. The city is matched by whole-word location name in the address. No single match puts the office in an Unassigned location and lists it as Needs a city.",
          "Adopts an existing hand-made office with the same name (keeps its city), updates name, points, position, and radius, and reactivates or deactivates offices to match Office Presence.",
          "Never deletes an office and never changes the city of an office that is already synced.",
          "Guardrail: if Office Presence returns no usable offices while synced offices exist, or the sync would deactivate more than half of the active synced offices, nothing is changed unless an admin forces it.",
        ],
      },
      {
        type: "subheading",
        text: "SOP",
      },
      {
        type: "list",
        ordered: true,
        items: [
          "Open Locations and offices and read the sync status: last run, source (admin or cron), result, counts.",
          "Click Preview to see the planned changes. Nothing is written.",
          "Click Sync now to apply. Read the counts and any skipped rows.",
          "Assign a city to each office that Needs a city.",
          "On dev, which shares the prod database, Sync now writes real office rows. Take a Neon snapshot first.",
        ],
      },
      {
        type: "troubleshooting",
        items: [
          {
            problem: "Sync says not configured",
            fix: "OFFICE_PRESENCE_EXPORT_SECRET is not set on this Vercel project. Set it to Office Presence's CRON_SECRET in the Vercel dashboard and redeploy.",
          },
          {
            problem: "Sync fails with an HTTP error or timeout",
            fix: "Check OFFICE_PRESENCE_URL and that Office Presence is up. The fetch times out after 10 seconds. A 401 or 403 usually means the secret does not match Office Presence's CRON_SECRET.",
          },
          {
            problem: "Sync refused (guardrail)",
            fix: "The sync would deactivate more than half of the active synced offices, or Office Presence sent nothing usable. Check the Office Presence export first. Force only when the change is expected.",
          },
          {
            problem: "Offices are listed as Needs a city",
            fix: "The address did not match exactly one location name. Assign the city in the Needs a city list, or add the missing location first.",
          },
          {
            problem: "An office name or points will not edit",
            fix: "It is synced. Change it in Office Presence and sync again. Only the city can be changed here.",
          },
          {
            problem: "Scheduled sync did not run on dev",
            fix: "DISABLE_CRON_JOBS=true on dev blocks the scheduled run. Use Preview and Sync now.",
          },
        ],
      },
      {
        type: "links",
        items: [{ href: "/admin/locations", label: "Open Locations and offices" }],
      },
    ],
  },
  {
    id: "audit",
    title: "Audit log",
    blocks: [
      {
        type: "paragraph",
        text:
          "Audit (/admin/audit) records admin and system actions: config changes, impersonation, token operations, visit edits, legal publishes, cron runs, and more.",
      },
      {
        type: "subheading",
        text: "Search filters",
      },
      {
        type: "list",
        items: [
          "Target user: email or name of the affected user.",
          "Actor: admin who performed the action.",
          "Action type: partial match on action code (e.g. config_update, impersonate_start).",
          "Date range: from / to for investigation.",
          "Display timezone: times are stored in UTC; pick IST, UTC, or another zone to display them.",
        ],
      },
      {
        type: "subheading",
        id: "audit-actions",
        text: "What each action means",
      },
      {
        type: "paragraph",
        text:
          "The Audit table stores UTC instants. The page shows them in your profile timezone, or any timezone you pick (including UTC). Actor is who the system recorded as sending the event. For Teams/email alerts, actor and target are often the same user. This log is not office presence.",
      },
      {
        type: "definitions",
        items: Object.entries(AUDIT_ACTION_GUIDE).map(([code, meta]) => ({
          id: auditActionAnchorId(code),
          term: meta.label,
          code,
          text: meta.summary,
        })),
      },
      {
        type: "subheading",
        text: "integration_alert types (Details)",
      },
      {
        type: "list",
        items: Object.entries(INTEGRATION_ALERT_TYPE_GUIDE).map(
          ([code, text]) => `${code}: ${text}`,
        ),
      },
      {
        type: "subheading",
        text: "When to use",
      },
      {
        type: "list",
        items: [
          "Investigate who changed office SSIDs or hours target.",
          "Confirm impersonation sessions for support tickets.",
          "Trace token regeneration or password resets.",
          "Review legacy heartbeat purge or maintenance purges.",
        ],
      },
      {
        type: "troubleshooting",
        items: [
          {
            problem: "No entries for a known action",
            fix: "Widen date range. Try action keyword without underscores. Some system actions use the breakglass user as actor.",
          },
          {
            problem: "Audit empty after database reset",
            fix: "Expected. Reset wipes audit log along with all pilot data.",
          },
        ],
      },
      {
        type: "links",
        items: [{ href: "/admin/audit", label: "Open Audit" }],
      },
    ],
  },
  {
    id: "settings",
    title: "Global settings",
    blocks: [
      {
        type: "paragraph",
        text:
          "Global settings (/admin/settings) controls pilot-wide behavior. Changes apply to all users unless a per-user override exists.",
      },
      {
        type: "subheading",
        text: "Global office targets",
      },
      {
        type: "list",
        items: [
          "Daily hours target (default 5).",
          "Monthly office days target (default 8).",
          "Office Wi-Fi SSIDs: one per line. Case-insensitive; strips band suffixes and (Unauthenticated). Prefix match supported.",
          "Max laptops per user.",
          "Pending token TTL, agent check-in interval, visit gap (minutes), agent health grace (hours). Legacy heartbeat retention is in Advanced.",
        ],
      },
      {
        type: "subheading",
        text: "HR exemption workflow toggle",
      },
      {
        type: "list",
        items: [
          "When on, users must wait for admin to log HR exemptions after notifying.",
          "When off, month and day notifications are auto-logged without admin review.",
        ],
      },
      {
        type: "subheading",
        text: "Scheduled jobs (cron)",
      },
      {
        type: "list",
        items: [
          "Two Vercel crons exist (vercel.json): agent-alerts daily at 10:00 UTC (15:30 IST) and purge-heartbeats daily at 00:15 UTC (05:45 IST). Vercel Hobby allows one run per day per cron.",
          "Agent alerts: Power Automate dispatch for eligible Teams alerts. After the alerts it runs the Office Presence offices sync, then the planner evening digest. A failure in the sync or the digest never fails agent-alerts; the error is recorded in the run summary.",
          "Purge heartbeats: deletes raw legacy heartbeats and activity ticks older than retention. Visits and per-day API-hit totals are kept.",
          "The settings page lists only these two top-level jobs. Offices sync and the plan digest run inside agent-alerts and are hidden from the list.",
          "There is no weekly office schedule sync cron.",
          "Run now: manual trigger for testing. Health: Working, Never run, Overdue, Failed.",
          "DISABLE_CRON_JOBS=true (set on dev) makes every scheduled and manual run skip without writing a run record. Do not set it on prod.",
        ],
      },
      {
        type: "subheading",
        text: "Power Automate webhook secret",
      },
      {
        type: "list",
        items: [
          "Set POWER_AUTOMATE_WEBHOOK_SECRET in Vercel on both dev and prod projects. It is env-only and is not stored in the database.",
          "Webhook URL lives in POWER_AUTOMATE_WEBHOOK_URL env (never shown in UI).",
          "The Generate new secret button is disabled when the env var is set.",
          "Send test notification to your admin email.",
        ],
      },
      {
        type: "subheading",
        text: "Database stats and maintenance",
      },
      {
        type: "list",
        items: [
          "Database stats: row counts for major tables.",
          "Data maintenance: preview and purge old rows by table and age. Type DELETE to confirm. Never purges users, visits, or open requests.",
        ],
      },
      {
        type: "subheading",
        text: "Pilot controls",
      },
      {
        type: "list",
        items: [
          "OTP self-registration toggle (default on for the pilot).",
          "Push agent update to all devices.",
          "Danger zone: database reset (type RESET). Wipes all data; recreates breakglass admin.",
        ],
      },
      {
        type: "subheading",
        text: "Legal / terms versioning",
      },
      {
        type: "list",
        items: [
          "Edit draft terms and privacy sections.",
          "Save draft without affecting users.",
          "Publish increments legal version; users must re-accept on next login.",
          "Change summary shown on accept screen.",
        ],
      },
      {
        type: "troubleshooting",
        items: [
          {
            problem: "SSID change not reflecting for a user",
            fix: "Save global config. Recent agent activity is backfilled. User may need a new sync cycle (up to 6 min by default). Manual check-in uses current SSID list immediately.",
          },
          {
            problem: "Cron shows Overdue",
            fix: "Vercel Hobby limits cron frequency. Run job manually from settings. Check Vercel cron logs and CRON_SECRET.",
          },
          {
            problem: "Power Automate test fails",
            fix: "Verify POWER_AUTOMATE_WEBHOOK_URL and POWER_AUTOMATE_WEBHOOK_SECRET in Vercel. Confirm the active secret matches the PA Condition. Check flow run history in Power Automate.",
          },
          {
            problem: "Save global config returns error",
            fix: "Check numeric bounds (hours 0.5-24, devices 1-50, etc.). Review Audit for validation details.",
          },
        ],
      },
      {
        type: "links",
        items: [{ href: "/admin/settings", label: "Open Global settings" }],
      },
    ],
  },
  {
    id: "notifications",
    title: "Notifications and Power Automate",
    blocks: [
      {
        type: "paragraph",
        text:
          "Alerts can go to the in-app notifications (the bell in the header), Microsoft Teams (via Power Automate), or both depending on user prefs and alert type. Admins also get a separate inbox count in the header for open requests.",
      },
      {
        type: "subheading",
        text: "Setup (one-time)",
      },
      {
        type: "list",
        ordered: true,
        items: [
          "Set POWER_AUTOMATE_WEBHOOK_URL in Vercel to your HTTP trigger URL (both dev and prod projects).",
          "Set POWER_AUTOMATE_WEBHOOK_SECRET in Vercel (required; same value in Power Automate Condition).",
          "In Power Automate, add a Condition on trigger header X-Office-Pulse-Token equals your secret.",
          "Parse JSON body fields (alert type, user email, message) in subsequent steps.",
          "Send test notification from Global settings to verify.",
        ],
      },
      {
        type: "subheading",
        text: "Alert types",
      },
      {
        type: "list",
        items: [
          "OTP login: plain-text email with one-time code (separate from webhook; uses email delivery configured for auth).",
          "hours_started: user reached start threshold for the day (also from agent sync).",
          "hours_met: user met daily target.",
          "not_in_office: reminder when expected in office but no presence.",
          "agent_stale: no agent sync or activity within grace period.",
          "custom: admin-sent message from user profile.",
          "Planner digest: evening summary of the next working day (Friday covers Monday) for the people and locations a user follows. Delivered to the app, Teams, or both, per the user's digest channel. Sent from the agent-alerts cron.",
          "Planner arrival alert: tells followers that a colleague is in the office today. In-app only (the bell). Sent once per follower per day.",
          "Digests and arrival alerts go only to planner pilot users until Release planner to all users is on in Global settings.",
        ],
      },
      {
        type: "subheading",
        text: "Per-user notification prefs",
      },
      {
        type: "list",
        items: [
          "On Users & tokens, expand Notifications and out of office on a user card.",
          "Set channel per alert type: app only, Teams, both, or off.",
          "Office schedule and OOO affect whether not_in_office, behind, and stale alerts fire. OOO does not block hours_started or hours_met (office check-in / target) notifications.",
          "Agent grace extension can suppress stale alerts for travel.",
        ],
      },
      {
        type: "troubleshooting",
        items: [
          {
            problem: "Teams messages never arrive",
            fix: "Check webhook URL env, secret match, and user channel prefs. Agent-alerts cron runs once daily on Hobby; some alerts also fire on agent sync.",
          },
          {
            problem: "OTP emails not received",
            fix: "OTP delivery depends on auth email configuration. User should check spam. Rate limits apply per email.",
          },
          {
            problem: "Too many stale alerts",
            fix: "Raise agent health grace globally or per user. Confirm laptops are not sleeping indefinitely without wake.",
          },
        ],
      },
    ],
  },
  {
    id: "legal",
    title: "Legal and terms versioning",
    blocks: [
      {
        type: "paragraph",
        text:
          "Terms and privacy content is versioned. Users see /terms and /privacy. After you publish a new version, users are prompted to accept at /terms/accept before using the app.",
      },
      {
        type: "subheading",
        text: "Workflow",
      },
      {
        type: "list",
        ordered: true,
        items: [
          "Edit draft sections in Global settings legal panel.",
          "Save draft (no user impact).",
          "Preview via public /terms and /privacy links (published version) or draft preview if available.",
          "Publish: bumps legal version, sets published timestamp, requires re-acceptance.",
          "Add a change summary so users know what changed.",
        ],
      },
      {
        type: "subheading",
        text: "Good practice",
      },
      {
        type: "list",
        items: [
          "Keep language aligned with the hobby pilot disclaimer.",
          "Publish during low-traffic windows.",
          "Check Audit for legal_publish events.",
        ],
      },
      {
        type: "troubleshooting",
        items: [
          {
            problem: "Admin locked out after publish",
            fix: "Admins must also accept new terms. Open /terms/accept while signed in.",
          },
          {
            problem: "Draft not saving",
            fix: "Ensure section titles are filled. Check network and session. Review API error in browser devtools.",
          },
        ],
      },
      {
        type: "links",
        items: [
          { href: "/terms", label: "Public terms" },
          { href: "/privacy", label: "Public privacy" },
        ],
      },
    ],
  },
  {
    id: "agent",
    title: "Agent troubleshooting",
    blocks: [
      {
        type: "paragraph",
        text:
          "The Windows agent (My Office Pulse) wakes every 2 minutes via scheduled task PwCOfficePulse and records a local pulse on disk. It syncs immediately on office enter or exit, Wi-Fi change, sleep or wake, and when the daily target is met. It sends one compact health_ping per hour so the laptop stays Healthy, and uploads activity ticks and the daily summary on true day rollover. A separate task, PwCOfficePulseWatchdog, repairs a broken agent (see Agent rollout). Users install via setup command from Settings. No IT admin rights required for default install to %LOCALAPPDATA%\\OfficeTracker\\.",
      },
      {
        type: "subheading",
        text: "SSID detection order",
      },
      {
        type: "list",
        ordered: true,
        items: [
          "netsh wlan show interfaces (preferred connected WLAN).",
          "Get-NetConnectionProfile when netsh has no valid SSID (may show pwcglb.com captive portal name).",
          "WMI fallback if needed.",
        ],
      },
      {
        type: "subheading",
        text: "Common issues",
      },
      {
        type: "troubleshooting",
        items: [
          {
            problem: "SSID shows none or wrong network",
            fix: "Location may be blocked by IT; agent uses NetConnectionProfile fallback. User can manual check-in. Verify office SSID is on global allowlist.",
          },
          {
            problem: "Agent stale on dashboard",
            fix: "Laptop asleep, task disabled, or token invalid. Re-run install.ps1 from zip in PowerShell. Check Task Scheduler for PwCOfficePulse.",
          },
          {
            problem: "Agent sync stops after sleep",
            fix: "Normal until wake. Visit gap may have closed the visit; new sync starts a new visit. User can check in manually after long sleep.",
          },
          {
            problem: "PowerShell window flashes",
            fix: "Task should use wscript.exe run-heartbeat.vbs. Re-run install.ps1 to fix task registration.",
          },
          {
            problem: "Wrong laptop serial",
            fix: "Token bound to different BIOS serial. Issue new token or remove wrong device in admin.",
          },
          {
            problem: "Agent version outdated",
            fix: "Check the Agent status panel on Users & tokens first. A laptop outside the canary allowlist is compared to fleet-stable, so it is Current when it runs fleet-stable even if the repo version is newer. If it is truly behind its target, the user runs the update command from Settings. Do not use Push agent update to all devices during a canary soak.",
          },
          {
            problem: "Office time started at home after turning the laptop on",
            fix: "After a long sleep the agent needs a live netsh SSID before office enter (BUG-031), so a stale pwcglb.com name cannot start a visit. This is in the canary build (1.5.39 and later) and reaches the fleet only after promote. Fix the visit on the user report.",
          },
          {
            problem: "Visit started from a single pwcglb.com reading",
            fix: "The canary build (1.5.42) holds the first pwcglb.com network-profile reading and accepts it only when a matching sample follows within 10 minutes (BUG-032). Laptops still on fleet-stable do not have this yet. Correct the visit on the user report.",
          },
          {
            problem: "Check-out time is the next morning after a long sleep",
            fix: "The canary build (1.5.35 and later) closes the visit at the lid-close time (BUG-030). Laptops still on fleet-stable can stamp a later time. Correct the visit on the user report.",
          },
          {
            problem: "Need to see what the agent decided on a laptop",
            fix: "Ask the user for %LOCALAPPDATA%\\OfficeTracker\\logs\\last-run-summary.txt first. It says in plain English whether the agent woke from a long sleep, whether office Wi-Fi was confirmed, and whether office time started or was skipped. heartbeat.log has [DIAG/...] lines for the same decisions.",
          },
        ],
      },
      {
        type: "subheading",
        text: "User report logs (when to use)",
      },
      {
        type: "list",
        items: [
          "Visits and Wi-Fi and sync activity: office hours, enter/exit, SSID changes, health/sync. Use these first.",
          "Activity ticks checkbox: dense 2-minute SSID trail for the selected day after end-of-day upload. Off by default.",
          "Debug: last uploaded ticks: last 12 ticks on the server (often last night until midnight flush). Display limit, not live status.",
          "Laptop %LOCALAPPDATA%\\OfficeTracker\\logs\\heartbeat.log: sync or update failures. Size-capped on the machine, not a day count. Local 2-minute pulse and queue size are not Global settings.",
        ],
      },
      {
        type: "links",
        items: [
          { href: "/admin/settings#diagnostic-retention", label: "Diagnostic retention (keep ticks 1-30 days)" },
          { href: "/admin/settings#agent-sync", label: "Agent health grace and visit gap" },
          { href: "/admin/settings#cron-jobs", label: "purge-heartbeats cron" },
          { href: "/admin/settings#data-maintenance", label: "Data maintenance (manual older purge)" },
        ],
      },
      {
        type: "subheading",
        text: "Install checklist for support",
      },
      {
        type: "list",
        ordered: true,
        items: [
          "Download agent zip from Settings (session required).",
          "Extract fully (nested PwCOfficePulse folder is common on OneDrive Downloads).",
          "Open PowerShell in extract folder (not cmd.exe).",
          "Paste install command from Settings. Wait for success message.",
          "Confirm first agent sync in admin user card within 5 minutes.",
        ],
      },
    ],
  },
  {
    id: "agent-rollout",
    title: "Agent rollout (canary and fleet-stable)",
    blocks: [
      {
        type: "paragraph",
        text:
          "A new agent build does not go to every laptop. The server hands each user one of two target versions. Allowlisted users (the canary soak group) get the canary build, which is always the agent version in the deployed repo (agent/version.txt). Everyone else gets the fleet-stable version stored in Global settings. A laptop only updates when it is behind its own target. Merging a release to production does not roll the agent out to the fleet.",
      },
      {
        type: "subheading",
        text: "Controls (Global settings, Agent rollout)",
      },
      {
        type: "list",
        items: [
          "Rollout mode: allowlist (default) or everyone. In allowlist mode only the canary allowlist gets the canary version.",
          "Canary allowlist: a multi-select of users. The default is the soak owner, soumitra.m.mandal@pwc.com. The canary version itself cannot be edited; it follows the deployed repo.",
          "Fleet-stable version: the build everyone outside the allowlist is told to run. The code default is 1.5.24; read the live value on the Agent status panel.",
          "Promote canary to everyone: copies the canary version into fleet-stable, sets mode to everyone, and snapshots the reviewed agent files for the watchdog. Needs the confirm box. It is recorded in Audit as agent_rollout_promote_everyone.",
          "Push agent update to all devices (Pilot controls) and the per-device force update queue a repair for laptops. Do not use them during a canary soak.",
        ],
      },
      {
        type: "subheading",
        text: "Agent status (Users & tokens)",
      },
      {
        type: "list",
        items: [
          "Paginated table of every laptop: installed version, expected version for that user, status (Current, Needs update, Unknown), and a Canary allowlist tag.",
          "Laptops outside the allowlist are compared to fleet-stable only. Canary is not their target, so a fleet laptop on fleet-stable is Current.",
          "The panel never queues an update. It is a read-only report.",
        ],
      },
      {
        type: "subheading",
        text: "Watchdog",
      },
      {
        type: "list",
        items: [
          "PwCOfficePulseWatchdog is a second scheduled task, separate from PwCOfficePulse. It runs hourly and at logon, and repairs a laptop whose agent is behind or broken.",
          "It targets the fleet-stable version, not the canary, and downloads from the immutable snapshot taken at promote time, so a later canary deploy cannot leak into a repair.",
          "Routine update, setup, and reinstall leave an existing watchdog alone. Replacing it is a separate, explicit operation.",
        ],
      },
      {
        type: "subheading",
        text: "SOP: ship a new agent build",
      },
      {
        type: "list",
        ordered: true,
        items: [
          "Confirm mode is allowlist and the fleet-stable version is unchanged before the release deploys. Check the Agent status panel.",
          "Deploy the release. Only the canary allowlist picks up the new version.",
          "Soak on the canary laptop for a few days. Confirm version.txt in %LOCALAPPDATA%\\OfficeTracker matches the build, a fresh START v... line appears in logs\\heartbeat.log within about 3 minutes, the dashboard shows a recent sync, and the soft-update log lines still appear when the server version is newer.",
          "Watch Admin reports and Agent follow-up for stale or odd canary users.",
          "Promote only when the owner explicitly approves fleet rollout. Do not promote, set mode to everyone, or push a forced update on your own judgement.",
          "After promote, check the Agent status panel until laptops move to Current. Laptops that cannot sync need Copy update command from Settings.",
        ],
      },
      {
        type: "troubleshooting",
        items: [
          {
            problem: "Canary laptop is not picking up the new version",
            fix: "Confirm the user is on the canary allowlist (Canary allowlist tag on Agent status) and that the deployment is live. The laptop updates on its next sync or hourly update check. If it is stuck, run Copy update command from Settings on that laptop.",
          },
          {
            problem: "Fleet laptops show Needs update after a release",
            fix: "They are compared to fleet-stable, not the canary. If the installed version is below fleet-stable, the laptop is behind. Ask the user for Copy update command, or let the watchdog repair it.",
          },
          {
            problem: "Many laptops stopped syncing after an agent change",
            fix: "The agent runs from a .txt copy with Invoke-Expression, so a parse error silences a laptop. Check logs\\heartbeat.log for the last START line and parse the .txt. Laptops cannot self-heal from a broken build until someone runs Copy update command, or the watchdog repairs them. Do not ship another fleet change while investigating.",
          },
        ],
      },
      {
        type: "links",
        items: [
          { href: "/admin/settings", label: "Open Global settings" },
          { href: "/admin/users", label: "Open Users & tokens (Agent status)" },
        ],
      },
    ],
  },
  {
    id: "faq",
    title: "FAQ",
    blocks: [
      {
        type: "list",
        items: [
          "Q: Is this official PwC software? A: No. My Office Pulse is a voluntary hobby pilot, not IT-approved production tooling.",
          "Q: Can users see office SSID names? A: No. SSIDs are server-side only. Users see whether they are in office, not which network matched.",
          "Q: Does VPN count as office? A: No. GlobalProtect and other VPNs are ignored for presence.",
          "Q: How many laptops per person? A: Configurable max (default from global settings). One token per laptop.",
          "Q: What happens if we change hours target mid-month? A: Applies to future calculations. Past visit records are unchanged.",
          "Q: Can we delete one user without reset? A: Use user management; there is no single-click delete in the guide UI. Database reset wipes everything.",
          "Q: Who can access /admin? A: Only users with role=admin. Breakglass account is always admin.",
          "Q: How do we add a second admin? A: Create or edit user and set role to admin.",
          "Q: Where are secrets stored? A: Agent tokens are bcrypt hashes. The Power Automate webhook secret (POWER_AUTOMATE_WEBHOOK_SECRET), BREAKGLASS, AUTH_SECRET, CRON_SECRET, and OFFICE_PRESENCE_EXPORT_SECRET live in Vercel env only, not in the database.",
          "Q: Can cron run more than once a day on Vercel Hobby? A: No. Hourly crons are rejected. Use daily schedules or manual Run now.",
          "Q: Does a day under 5 hours count toward the monthly office days? A: Yes. Any office presence that day counts. The 5 hour target only drives hours met, remaining hours, and alerts.",
          "Q: Does merging to production roll the new agent out to everyone? A: No. Agent targeting is separate. Only allowlisted canary users pull a new agent build until an admin promotes it.",
          "Q: Where does the planner get its office list? A: From Locations and offices. Offices can be added by hand or synced daily from Office Presence.",
        ],
      },
    ],
  },
  {
    id: "good-to-know",
    title: "Good to know and pilot limitations",
    blocks: [
      {
        type: "paragraph",
        text:
          "My Office Pulse is a hobby project for a small pilot. It is not supported by PwC IT, Global Security, or HR systems of record.",
      },
      {
        type: "list",
        items: [
          "Compliance numbers are indicative for the pilot, not payroll or HR evidence.",
          "Browser dashboard cannot detect Wi-Fi; only the Windows agent or manual check-in counts.",
          "Neon free tier and Vercel Hobby impose rate and cron limits.",
          "ALLOW_REGISTRATION=false blocks the legacy /register password page only. OTP self-registration uses the admin toggle.",
          "Never commit .env.local, database files, or webhook secrets to git.",
          "Use Audit and breakglass sparingly; impersonation is for support, not routine browsing.",
          "Agent install is per-user AppData by default; Program Files install requires -RequireAdmin.",
          "Timezone defaults to Asia/Kolkata; global reporting uses user timezone for day boundaries.",
        ],
      },
    ],
  },
  {
    id: "emergency",
    title: "Emergency and breakglass",
    blocks: [
      {
        type: "paragraph",
        text:
          "When normal admin access fails (lost password, corrupted data, locked terms), use breakglass credentials from Vercel environment variables.",
      },
      {
        type: "subheading",
        text: "Breakglass access",
      },
      {
        type: "list",
        ordered: true,
        items: [
          "Set BREAKGLASS_EMAIL and BREAKGLASS_PASSWORD in Vercel (and .env.local for dev).",
          "Sign in at /login with password mode using those credentials.",
          "Breakglass user is recreated on deploy seed and after database reset.",
          "Cannot be impersonated by other admins.",
        ],
      },
      {
        type: "subheading",
        text: "Database reset (last resort)",
      },
      {
        type: "list",
        items: [
          "Global settings, Pilot controls, Danger zone: type RESET to wipe all pilot data.",
          "Recreates default AppConfig and breakglass admin.",
          "All users, visits, tokens, and audit history are deleted.",
          "For schema-only issues, prefer RUN_DB_SETUP_ON_DEPLOY=true or server startup migration instead of reset.",
        ],
      },
      {
        type: "subheading",
        text: "Production recovery checklist",
      },
      {
        type: "list",
        ordered: true,
        items: [
          "Verify Vercel env: AUTH_SECRET, NEXT_PUBLIC_APP_URL, POSTGRES_*, BREAKGLASS_*, POWER_AUTOMATE_WEBHOOK_URL, POWER_AUTOMATE_WEBHOOK_SECRET.",
          "Sign in with breakglass. Re-seed office SSIDs and targets if reset.",
          "Re-create pilot users or re-enable OTP self-registration temporarily.",
          "Have users re-install agent with new tokens after a full reset.",
          "Set or rotate POWER_AUTOMATE_WEBHOOK_SECRET in Vercel (both projects) and update the PA Condition.",
        ],
      },
      {
        type: "troubleshooting",
        items: [
          {
            problem: "All admins locked out",
            fix: "Use breakglass password login. If breakglass env missing, set vars in Vercel and redeploy to run ensureBreakglassAdmin.",
          },
          {
            problem: "App returns 500 after deploy",
            fix: "Check Vercel function logs. Run db:push against Neon. Confirm POSTGRES_PRISMA_URL is set without wrong prefix.",
          },
          {
            problem: "Session invalid for everyone",
            fix: "AUTH_SECRET may have changed. Users must sign in again.",
          },
        ],
      },
    ],
  },
];

export const ADMIN_GUIDE_NAV = ADMIN_GUIDE_SECTIONS.map((s) => ({
  id: s.id,
  title: s.title,
}));
