"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  fiscalYearEndMonthForStart,
  formatFiscalYearSpanLabel,
  MONTH_NAMES,
} from "@/lib/fiscal-year";
import {
  ADMIN_SETTINGS_HASH,
  hashOpensAdvancedAgentOptions,
} from "@/lib/admin-settings-hash";
import { buildPlannerSettingsPatch } from "@/lib/planner/admin-ui-helpers";

export function AdminSettingsForm({
  hoursTarget,
  monthlyDaysTarget,
  monthlyPointsTarget,
  pointsStartMonthKey,
  plannerReleasedToAll,
  officeSsids,
  maxDevicesPerUser,
  pendingTokenTtlDays,
  heartbeatRetentionDays,
  heartbeatIntervalMinutes,
  agentStaleMinutes,
  agentStaleGraceHours,
  agentMode,
  fiscalYearStartMonth,
  fiscalYearEndMonth,
}: {
  hoursTarget: number;
  monthlyDaysTarget: number;
  monthlyPointsTarget: number;
  pointsStartMonthKey: string;
  plannerReleasedToAll: boolean;
  officeSsids: string[];
  maxDevicesPerUser: number;
  pendingTokenTtlDays: number;
  heartbeatRetentionDays: number;
  heartbeatIntervalMinutes: number;
  agentStaleMinutes: number;
  agentStaleGraceHours: number;
  agentMode: string;
  fiscalYearStartMonth: number;
  fiscalYearEndMonth: number;
}) {
  const router = useRouter();
  const [target, setTarget] = useState(hoursTarget);
  const [daysTarget, setDaysTarget] = useState(monthlyDaysTarget);
  const [pointsTarget, setPointsTarget] = useState(monthlyPointsTarget);
  const [pointsStartMonth, setPointsStartMonth] = useState(pointsStartMonthKey);
  const [releasedToAll, setReleasedToAll] = useState(plannerReleasedToAll);
  const [ssidText, setSsidText] = useState(officeSsids.join("\n"));
  const [maxDevices, setMaxDevices] = useState(maxDevicesPerUser);
  const [tokenTtl, setTokenTtl] = useState(pendingTokenTtlDays);
  const [heartbeatRetention, setHeartbeatRetention] = useState(heartbeatRetentionDays);
  const [heartbeatInterval, setHeartbeatInterval] = useState(heartbeatIntervalMinutes);
  const [staleMinutes, setStaleMinutes] = useState(agentStaleMinutes);
  const [graceHours, setGraceHours] = useState(agentStaleGraceHours);
  const [mode, setMode] = useState(agentMode === "heartbeat" ? "heartbeat" : "events");
  const [fyStartMonth, setFyStartMonth] = useState(fiscalYearStartMonth);
  const [fyEndMonth, setFyEndMonth] = useState(fiscalYearEndMonth);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  useEffect(() => {
    function syncHash() {
      if (typeof window === "undefined") return;
      const hash = window.location.hash;
      if (hashOpensAdvancedAgentOptions(hash)) {
        setAdvancedOpen(true);
        const id = hash.replace(/^#/, "");
        requestAnimationFrame(() => {
          document.getElementById(id)?.scrollIntoView({ block: "start" });
        });
      }
    }
    syncHash();
    window.addEventListener("hashchange", syncHash);
    return () => window.removeEventListener("hashchange", syncHash);
  }, []);

  function handleFyStartChange(month: number) {
    setFyStartMonth(month);
    setFyEndMonth(fiscalYearEndMonthForStart(month));
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setSaved(false);

    const planner = buildPlannerSettingsPatch({
      monthlyPointsTarget: pointsTarget,
      pointsStartMonthKey: pointsStartMonth,
      plannerReleasedToAll: releasedToAll,
    });
    if (!planner.ok) {
      setLoading(false);
      setError(planner.error);
      return;
    }

    const ssidList = ssidText
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const res = await fetch("/api/admin/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        hoursTarget: target,
        monthlyDaysTarget: daysTarget,
        monthlyPointsTarget: planner.value.monthlyPointsTarget,
        pointsStartMonthKey: planner.value.pointsStartMonthKey,
        plannerReleasedToAll: planner.value.plannerReleasedToAll,
        officeSsids: ssidList,
        maxDevicesPerUser: maxDevices,
        pendingTokenTtlDays: tokenTtl,
        heartbeatRetentionDays: heartbeatRetention,
        heartbeatIntervalMinutes: heartbeatInterval,
        agentStaleMinutes: staleMinutes,
        agentStaleGraceHours: graceHours,
        agentMode: mode,
        fiscalYearStartMonth: fyStartMonth,
        fiscalYearEndMonth: fyEndMonth,
      }),
    });

    setLoading(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? "Failed to save");
      return;
    }

    setSaved(true);
    router.refresh();
  }

  return (
    <form onSubmit={handleSave} className="space-y-6">
      <section className="card p-6">
        <h2 className="mb-4 text-lg font-medium">Global office targets</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="text-muted">Daily hours target</span>
            <input
              type="number"
              min={0.5}
              max={24}
              step={0.5}
              value={target}
              onChange={(e) => setTarget(Number(e.target.value))}
              className="mt-1 w-full max-w-xs rounded-lg border px-3 py-2"
            />
          </label>
          <label className="block text-sm">
            <span className="text-muted">Monthly office days target</span>
            <input
              type="number"
              min={1}
              max={31}
              step={1}
              value={daysTarget}
              onChange={(e) => setDaysTarget(Number(e.target.value))}
              className="mt-1 w-full max-w-xs rounded-lg border px-3 py-2"
            />
          </label>
        </div>
      </section>

      <section className="card p-6">
        <h2 className="mb-2 text-lg font-medium">Office planner</h2>
        <p className="mb-4 text-sm text-muted">
          Points per office day are set on the{" "}
          <Link href="/admin/locations" className="text-accent hover:underline">
            Locations page
          </Link>
          . A month is met when points earned reach the target below.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="text-muted">Monthly points target</span>
            <input
              type="number"
              min={1}
              max={31}
              step={1}
              value={pointsTarget}
              onChange={(e) => setPointsTarget(Number(e.target.value))}
              className="mt-1 w-full max-w-xs rounded-lg border px-3 py-2"
            />
            <span className="mt-1 block text-xs text-muted">Whole number from 1 to 31. Default 8.</span>
          </label>
          <div className="block text-sm">
            <label htmlFor="points-start-month" className="text-muted">
              Points start month
            </label>
            <div className="mt-1 flex max-w-xs items-center gap-2">
              <input
                id="points-start-month"
                type="month"
                value={pointsStartMonth}
                onChange={(e) => setPointsStartMonth(e.target.value)}
                className="picker-input w-full rounded-lg border px-3 py-2"
              />
              <button
                type="button"
                onClick={() => setPointsStartMonth("")}
                disabled={pointsStartMonth === ""}
                className="btn-secondary shrink-0 px-3 py-2 text-sm disabled:opacity-50"
              >
                Clear month
              </button>
            </div>
            <span className="mt-1 block text-xs text-muted">
              Months before this use the old 8 days rule. Leave empty to keep days for every month.
            </span>
          </div>
        </div>
        <label className="mt-4 flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            checked={releasedToAll}
            onChange={(e) => setReleasedToAll(e.target.checked)}
            className="mt-1 h-4 w-4 accent-[var(--pwc-orange)]"
          />
          <span>
            <span className="font-medium">Release planner to all users</span>
            <span className="block text-xs text-muted">
              Off keeps digests and arrival alerts to the pilot list only.
            </span>
          </span>
        </label>
      </section>

      <section className="card p-6">
        <h2 className="mb-2 text-lg font-medium">Fiscal year</h2>
        <p className="mb-4 text-sm text-muted">
          Defines which months count as a fiscal year for year compliance and FY exports. The year
          always spans exactly 12 months.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="text-muted">Start month</span>
            <select
              value={fyStartMonth}
              onChange={(e) => handleFyStartChange(Number(e.target.value))}
              className="mt-1 w-full max-w-xs rounded-lg border px-3 py-2"
            >
              {MONTH_NAMES.map((name, index) => (
                <option key={name} value={index + 1}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            <span className="text-muted">End month</span>
            <select
              value={fyEndMonth}
              disabled
              className="mt-1 w-full max-w-xs rounded-lg border bg-muted/20 px-3 py-2"
            >
              {MONTH_NAMES.map((name, index) => (
                <option key={name} value={index + 1}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="mt-2 text-xs text-muted">
          Current span: {formatFiscalYearSpanLabel({ startMonth: fyStartMonth, endMonth: fyEndMonth })}
        </p>
      </section>

      <section className="card p-6">
        <h2 className="mb-2 text-lg font-medium">Office Wi-Fi SSIDs (global)</h2>
        <p className="mb-3 text-sm text-muted">
          One SSID per line (or comma-separated). Matching is case-insensitive. Windows may append
          band numbers or <code className="text-xs">(Unauthenticated)</code> to captive portal names;
          the server strips those automatically. Prefix matching is supported:{" "}
          <code className="text-xs">pwcglb.com</code> matches{" "}
          <code className="text-xs">pwcglb.com 2 (Unauthenticated)</code>. Optional trailing{" "}
          <code className="text-xs">*</code> is allowed (e.g. <code className="text-xs">pwcglb.com*</code>
          ).
        </p>
        <p className="mb-3 text-xs text-muted">
          Recommended defaults: <code>OfficeConnect</code>, <code>ExternalConnect</code>,{" "}
          <code>pwcglb.com</code>. Set <code>DEFAULT_OFFICE_SSIDS</code> in Vercel env to seed new
          installs; admin edits here apply immediately and backfill recent agent activity.
        </p>
        <textarea
          value={ssidText}
          onChange={(e) => setSsidText(e.target.value)}
          rows={4}
          className="w-full rounded-lg border px-3 py-2 font-mono text-sm"
        />
      </section>

      <section className="card p-6">
        <h2 className="mb-4 text-lg font-medium">Max laptops per user</h2>
        <input
          type="number"
          min={1}
          max={50}
          value={maxDevices}
          onChange={(e) => setMaxDevices(Number(e.target.value))}
          className="w-full max-w-xs rounded-lg border px-3 py-2"
        />
      </section>

      <section id={ADMIN_SETTINGS_HASH.agentSync} className="card scroll-mt-20 p-6">
        <h2 className="mb-2 text-lg font-medium">Agent sync settings</h2>
        <p className="mb-4 text-sm text-muted">
          Agents wake every 2 minutes locally. Critical office in/out syncs immediately; health
          pings follow the check-in interval. Activity ticks still upload at end of day. Pending
          install tokens auto-revoke if never bound.
        </p>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block text-sm">
            <span className="text-muted">Pending token TTL (days)</span>
            <input
              type="number"
              min={1}
              max={90}
              value={tokenTtl}
              onChange={(e) => setTokenTtl(Number(e.target.value))}
              className="mt-1 w-full rounded-lg border px-3 py-2"
            />
          </label>
          <label className="block text-sm">
            <span className="text-muted">Agent check-in interval (minutes)</span>
            <input
              type="number"
              min={2}
              max={60}
              value={heartbeatInterval}
              onChange={(e) => setHeartbeatInterval(Number(e.target.value))}
              className="mt-1 w-full rounded-lg border px-3 py-2"
            />
          </label>
          <label className="block text-sm">
            <span className="text-muted">Visit gap (minutes)</span>
            <input
              type="number"
              min={2}
              max={60}
              value={staleMinutes}
              onChange={(e) => setStaleMinutes(Number(e.target.value))}
              className="mt-1 w-full rounded-lg border px-3 py-2"
            />
          </label>
          <label className="block text-sm">
            <span className="text-muted">Agent health grace (hours)</span>
            <input
              type="number"
              min={1}
              max={168}
              value={graceHours}
              onChange={(e) => setGraceHours(Number(e.target.value))}
              className="mt-1 w-full rounded-lg border px-3 py-2"
            />
          </label>
        </div>
        <p className="mt-2 text-xs text-muted">
          Keep visit gap at about 3 times the check-in interval. Health grace (default 24h) flags
          stale agents when no sync or activity for that long and the user is not out of office.
        </p>

        <details
          id={ADMIN_SETTINGS_HASH.advancedAgent}
          className="mt-4 scroll-mt-20 rounded-lg border border-[var(--border)] p-4 text-sm"
          open={advancedOpen}
          onToggle={(event) => setAdvancedOpen((event.target as HTMLDetailsElement).open)}
        >
          <summary className="cursor-pointer font-medium text-muted">Advanced agent options</summary>
          <div className="mt-4 space-y-4">
            <label className="block text-sm">
              <span className="text-muted">Agent mode</span>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value)}
                className="mt-1 w-full max-w-xs rounded-lg border px-3 py-2"
              >
                <option value="events">Events (recommended)</option>
                <option value="heartbeat">Legacy heartbeat only</option>
              </select>
              <span className="mt-1 block text-xs text-muted">
                Events mode uses POST /api/agent/sync. Legacy heartbeat is a fallback for older
                agents only.
              </span>
            </label>
            <label id={ADMIN_SETTINGS_HASH.diagnosticRetention} className="block scroll-mt-20 text-sm">
              <span className="text-muted">Diagnostic retention (days)</span>
              <input
                type="number"
                min={1}
                max={30}
                value={heartbeatRetention}
                onChange={(e) => setHeartbeatRetention(Number(e.target.value))}
                className="mt-1 w-full max-w-xs rounded-lg border px-3 py-2"
              />
              <span className="mt-1 block text-xs text-muted">
                How long raw diagnostic rows (legacy heartbeats and activity ticks) are kept.
                Visits, daily summaries, and API-hit day totals are kept. Purge runs via
                maintenance cron. Default 7 days.
              </span>
            </label>
          </div>
        </details>
      </section>

      {error && <p className="text-sm text-red-400">{error}</p>}
      {saved && <p className="text-sm text-green-400">Global config saved.</p>}

      <button type="submit" disabled={loading} className="btn-primary px-4 py-2 disabled:opacity-50">
        {loading ? "Saving..." : "Save global config"}
      </button>
    </form>
  );
}
