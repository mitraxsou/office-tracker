"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AdminVisitManager } from "./AdminVisitManager";
import { AdminCorrectDayModal } from "./AdminCorrectDayModal";
import { ComplianceExportButton } from "@/components/reports/ComplianceExportButton";
import { NotificationPrefsForm } from "./NotificationPrefsForm";
import { OutOfOfficeSection } from "./OutOfOfficeSection";
import { MonthlyReportSection } from "./reports/MonthlyReportSection";
import { exportDailyTrendCsv, MonthReportToolbar } from "./reports/ReportToolbar";
import type { MonthlyProgressState } from "@/lib/monthly-progress";
import { currentMonthKey } from "@/lib/month-range";
import { dayKeyInTimezone } from "@/lib/visits";
import {
  buildAdminUserReportHref,
  monthKeyFromDayKey,
  parseAdminUserReportQuery,
  resolveDefaultSelectedDate,
  summarizeSelectedDay,
} from "@/lib/admin-user-report-date";
import {
  describeResetRange,
  resetRangeFromPeriod,
  RESET_PERIOD_LABELS,
  type ResetPeriod,
} from "@/lib/data-reset";
import { AdminResetPasswordButton } from "./AdminResetPasswordButton";
import { AdminUserProfileChangeForm } from "./AdminUserProfileChangeForm";
import { AdminGrantComplianceExemption } from "./AdminGrantComplianceExemption";
import type { ProfileChangeRequestSummary } from "@/lib/profile-change-requests";
import { AdminUserReportSearch } from "./AdminUserReportSearch";
import { AdminUserReportSectionNav } from "./AdminUserReportSectionNav";
import { AdminSelectedDayWorkspace } from "./AdminSelectedDayWorkspace";
import {
  describeDeviceAgentVersion,
  summarizeDeviceAgentVersions,
} from "@/lib/agent-version-display";
import { formatPulseAge } from "@/lib/pulse-age";
import { AdminPresenceTimeline } from "./AdminPresenceTimeline";
import { MetricHelp } from "@/components/MetricHelp";
import { ADMIN_SETTINGS_HREF } from "@/lib/admin-settings-hash";
import type { AgentStatusDiagnostics } from "@/lib/agent-status-diagnostics";

function formatStamp(iso: string | null | undefined, timezone: string): string {
  if (!iso) return "None stored";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "None stored";
  return date.toLocaleString("en-IN", { timeZone: timezone });
}

function yesNo(value: boolean): string {
  return value ? "Yes" : "No";
}

function officeSsidText(officeSsid: boolean | null): string {
  if (officeSsid === null) return "No SSID stored";
  return officeSsid ? "Office SSID: Yes" : "Office SSID: No";
}

type UserReport = {
  user: {
    id: string;
    email: string;
    name: string | null;
    role: string;
    timezone: string;
    hoursTarget: number;
    agentDeregisteredAt: string | null;
  };
  today: {
    totalHours: number;
    laptopActiveHours: number;
    metTarget: boolean;
    agentHealthy: boolean;
    inOfficeNow: boolean;
    lastHeartbeat: string | null;
  };
  dailyTrend: Array<{
    date: string;
    totalHours: number;
    laptopActiveHours: number;
    metTarget: boolean;
  }>;
  visits: Array<{
    id: string;
    startAt: string;
    endAt: string | null;
    source: string;
    ssid: string | null;
  }>;
  heartbeats: Array<{
    id: string;
    recordedAt: string;
    inOffice: boolean;
    ssid: string | null;
    vpnGateway: string | null;
    source: string;
  }>;
  pulse: {
    pulsesLast24h: number;
    expectedPulsesPerDay: number;
    minutesSinceLastPulse: number | null;
    agentHealthy: boolean;
    lastHeartbeat: string | null;
    recentPulses: Array<{
      recordedAt: string;
      inOffice: boolean;
      ssid: string | null;
      vpnGateway: string | null;
      source: string;
    }>;
    lastSignal: {
      recordedAt: string;
      inOffice: boolean;
      ssid: string | null;
      vpnGateway: string | null;
      source: string;
    } | null;
  };
  agentStatus: AgentStatusDiagnostics;
  serverAgentVersion: string;
  agentTracking?: {
    serverAgentMode: string;
    signalSource: "activity_tick" | "heartbeat";
  };
  devices: Array<{
    id: string;
    serialNumber: string;
    lastSeenAt: string | null;
    installedAt?: string | null;
    uninstalledAt?: string | null;
    agentScriptVersion: string | null;
    agentVersionReportedAt: string | null;
    agentVersionStale: boolean;
    agentApiUrl: string | null;
    forceAgentUpdate: boolean;
  }>;
  serverAppUrl: string | null;
  lifecycleEvents?: Array<{
    id: string;
    deviceId: string | null;
    serialNumber: string;
    eventType: string;
    source: string;
    createdAt: string;
    metadata: Record<string, unknown> | null;
  }>;
  tokens: Array<{
    id: string;
    prefix: string;
    label: string | null;
    status: string;
    boundSerialNumber: string | null;
    expiresAt: string | null;
  }>;
  range: { days: number; from: string; to: string; month: string; currentMonth: string };
  apiHits?: {
    totals: { day: number; month: number; year: number };
    byDevice: Array<{
      deviceId: string;
      totals: { day: number; month: number; year: number };
    }>;
  };
  dayDiagnostics?: {
    dayKey: string;
    apiHits: {
      dayKey: string;
      total: number;
      byRoute: Record<string, number>;
      byDevice: Array<{ deviceId: string; total: number; byRoute: Record<string, number> }>;
    };
    pulseCount: number;
    firstSignalAt: string | null;
    lastSignalAt: string | null;
    largestGapMinutes: number | null;
    laptopActiveHours: number;
    officeHours: number;
    officeTransitions: number;
  } | null;
  heartbeatRetentionDays?: number;
  monthlyDaysTarget: number;
  monthlyProgress: {
    monthKey: string;
    qualifyingDays: number;
    officeVisitDays: number;
    daysInMonth: number;
    monthlyDaysTarget: number;
    metTarget: boolean;
    progressState: MonthlyProgressState;
    scoringMode?: "days" | "points";
    pointsEarned?: number;
    pointsTarget?: number;
    remainingPoints?: number;
  };
};

export function AdminUserReport({
  userId,
  profileChangeBlocked,
  profileChangeBlockedMessage,
  profileChangeOpenRequest,
  fiscalYearStartMonth,
  fiscalYearEndMonth,
}: {
  userId: string;
  profileChangeBlocked?: boolean;
  profileChangeBlockedMessage?: string | null;
  profileChangeOpenRequest?: ProfileChangeRequestSummary | null;
  fiscalYearStartMonth: number;
  fiscalYearEndMonth: number;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryState = useMemo(() => parseAdminUserReportQuery(searchParams), [searchParams]);
  const [monthKey, setMonthKey] = useState(
    () => queryState.month ?? currentMonthKey("Asia/Kolkata"),
  );
  const [data, setData] = useState<UserReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(queryState.date);
  const [officeSsids, setOfficeSsids] = useState<string[]>([]);
  const [resetConfirm, setResetConfirm] = useState("");
  const [resetScope, setResetScope] = useState<"tracking" | "all">("tracking");
  const [resetPeriod, setResetPeriod] = useState<ResetPeriod>("all");
  const [resetDay, setResetDay] = useState("");
  const [resetMonth, setResetMonth] = useState("");
  const [resetYear, setResetYear] = useState("");
  const [resetFrom, setResetFrom] = useState("");
  const [resetTo, setResetTo] = useState("");
  const [resetMessage, setResetMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [impersonating, setImpersonating] = useState(false);
  const [pushingDeviceId, setPushingDeviceId] = useState<string | null>(null);
  const [deregistering, setDeregistering] = useState(false);
  const [correctOpen, setCorrectOpen] = useState(false);

  const syncUrlState = useCallback(
    (nextMonth: string, nextDate: string | null) => {
      const href = buildAdminUserReportHref(userId, {
        month: nextMonth,
        date: nextDate,
      });
      router.replace(href, { scroll: false });
    },
    [router, userId],
  );

  const load = useCallback(
    async (month: string, preferredDate?: string | null) => {
      setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams();
        if (month) qs.set("month", month);
        if (preferredDate) qs.set("date", preferredDate);
        const res = await fetch(`/api/admin/users/${userId}/reports?${qs}`);
        if (!res.ok) {
          setError("Failed to load user report");
          return;
        }
        let json = (await res.json()) as UserReport;
        const nextDate = resolveDefaultSelectedDate({
          monthKey: json.range.month,
          timezone: json.user.timezone,
          dailyTrend: json.dailyTrend,
          preferredDate: preferredDate ?? null,
        });
        if (nextDate && nextDate !== preferredDate) {
          const dayQs = new URLSearchParams();
          dayQs.set("month", json.range.month);
          dayQs.set("date", nextDate);
          const dayRes = await fetch(`/api/admin/users/${userId}/reports?${dayQs}`);
          if (dayRes.ok) {
            json = (await dayRes.json()) as UserReport;
          }
        }
        setData(json);
        setMonthKey(json.range.month);
        setSelectedDate(nextDate);
        syncUrlState(json.range.month, nextDate);
      } finally {
        setLoading(false);
      }
    },
    [userId, syncUrlState],
  );
  async function pushDeviceAgentUpdate(deviceId: string) {
    setPushingDeviceId(deviceId);
    setActionError(null);
    const response = await fetch(`/api/admin/devices/${deviceId}/agent-update`, {
      method: "POST",
    });
    setPushingDeviceId(null);
    if (!response.ok) {
      setActionError("Failed to push agent update");
      return;
    }
    setData((current) =>
      current
        ? {
            ...current,
            devices: current.devices.map((device) =>
              device.id === deviceId ? { ...device, forceAgentUpdate: true } : device,
            ),
          }
        : current,
    );
  }

  async function deregisterAgent() {
    if (
      !confirm(
        "Deregister this user's agent? Active tokens will be revoked, registered laptops removed, and stale-agent checks will stop for this user. Issue a new token to re-enable the agent.",
      )
    ) {
      return;
    }
    setDeregistering(true);
    setActionError(null);
    const response = await fetch(`/api/admin/users/${userId}/agent-deregister`, {
      method: "POST",
    });
    setDeregistering(false);
    if (!response.ok) {
      setActionError("Failed to deregister agent");
      return;
    }
    await load(monthKey, selectedDate);
  }

  useEffect(() => {
    fetch("/api/admin/config")
      .then((r) => r.json())
      .then((data) => setOfficeSsids(data.config?.officeSsids ?? []))
      .catch(() => setOfficeSsids([]));
  }, []);

  useEffect(() => {
    void load(queryState.month ?? "", queryState.date);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const todayKey = useMemo(() => {
    if (!data) return dayKeyInTimezone(new Date(), "Asia/Kolkata");
    return dayKeyInTimezone(new Date(), data.user.timezone);
  }, [data]);

  const selectedDaySummary = useMemo(() => {
    if (!data || !selectedDate) return null;
    return summarizeSelectedDay({
      dayKey: selectedDate,
      timezone: data.user.timezone,
      hoursTarget: data.user.hoursTarget,
      dailyTrend: data.dailyTrend,
      visits: data.visits,
    });
  }, [data, selectedDate]);

  function selectDate(nextDate: string) {
    const nextMonth = monthKeyFromDayKey(nextDate);
    void load(nextMonth !== monthKey ? nextMonth : monthKey, nextDate);
  }

  function jumpToToday() {
    const tz = data?.user.timezone ?? "Asia/Kolkata";
    const key = dayKeyInTimezone(new Date(), tz);
    selectDate(key);
    document.getElementById("day-details")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function openCorrectDay() {
    setCorrectOpen(true);
  }

  const resetRange = useMemo(
    () =>
      resetRangeFromPeriod(resetPeriod, {
        day: resetDay,
        month: resetMonth,
        year: resetYear,
        from: resetFrom,
        to: resetTo,
      }),
    [resetPeriod, resetDay, resetMonth, resetYear, resetFrom, resetTo],
  );

  async function handleReset() {
    if (resetConfirm !== "RESET") {
      setActionError('Type RESET to confirm');
      return;
    }
    if (resetPeriod !== "all" && !resetRange) {
      setActionError("Pick a valid date range to clear");
      return;
    }
    if (!confirm(`Clear ${describeResetRange(resetRange)} for ${data?.user.email}?`)) return;

    setActionError(null);
    setResetMessage(null);
    const res = await fetch(`/api/admin/users/${userId}/reset-data`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scope: resetScope,
        confirm: "RESET",
        fromDayKey: resetRange?.fromDayKey,
        toDayKey: resetRange?.toDayKey,
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setActionError(body.error ?? "Reset failed");
      return;
    }
    setResetConfirm("");
    setResetMessage(
      `Cleared ${body.visitsDeleted ?? 0} visits and ${body.heartbeatsDeleted ?? 0} activity records for ${describeResetRange(resetRange)}.`,
    );
    load(monthKey, selectedDate);
  }

  async function handleDeleteUser() {
    if (!confirm(`Delete user ${data?.user.email} and all their data permanently?`)) return;
    const res = await fetch(`/api/admin/users/${userId}`, { method: "DELETE" });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      setActionError(body.error ?? "Delete failed");
      return;
    }
    router.push("/admin");
  }

  async function handleViewAsUser() {
    setImpersonating(true);
    setActionError(null);
    const res = await fetch(`/api/admin/users/${userId}/impersonate`, { method: "POST" });
    const body = await res.json().catch(() => ({}));
    setImpersonating(false);
    if (!res.ok) {
      setActionError(body.error ?? "Failed to start view-as mode");
      return;
    }
    router.push(body.redirectTo ?? "/dashboard");
    router.refresh();
  }

  if (loading && !data) return <p className="text-muted">Loading user report...</p>;
  if (error && !data) return <p className="text-red-400">{error}</p>;
  if (!data) return null;

  const agentHealthLabel = data.pulse.agentHealthy
    ? "Healthy"
    : data.pulse.lastHeartbeat
      ? "Stale"
      : "No activity";
  const installedVersionSummary = summarizeDeviceAgentVersions(data.devices);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-56">
          <Link href="/admin" className="text-sm text-accent hover:underline">
            ← Back to reports
          </Link>
          <h2 className="mt-1 text-xl font-medium">{data.user.email}</h2>
          {data.user.name && <p className="text-sm text-muted">{data.user.name}</p>}
          <p className="mt-1 text-xs text-muted">
            Agent {agentHealthLabel}
            {data.today.inOfficeNow ? " · In office now" : ""}
            {` · ${data.user.timezone}`}
          </p>
        </div>
        <AdminUserReportSearch
          currentUserId={data.user.id}
          preserveMonth={monthKey}
          preserveDate={selectedDate}
        />
        <button
          type="button"
          onClick={() => void handleViewAsUser()}
          disabled={impersonating}
          className="btn-secondary px-3 py-1.5 text-sm"
        >
          {impersonating ? "Starting..." : "View as user"}
        </button>
      </div>

      <AdminUserReportSectionNav onJumpToday={jumpToToday} onCorrect={openCorrectDay} />

      <MonthReportToolbar
        monthKey={monthKey}
        timezone={data.user.timezone}
        onMonthChange={(m) => void load(m)}
        onExport={() =>
          exportDailyTrendCsv(
            `user-${data.user.email}-${monthKey}.csv`,
            data.dailyTrend.map((d) => ({
              date: d.date,
              totalHours: d.totalHours,
              metTarget: d.metTarget,
            })),
          )
        }
      >
        <button
          type="button"
          onClick={() => void load(monthKey, selectedDate)}
          className="btn-secondary px-3 py-1 text-xs"
        >
          Refresh
        </button>
      </MonthReportToolbar>

      {selectedDaySummary && (
        <AdminSelectedDayWorkspace
          summary={selectedDaySummary}
          timezone={data.user.timezone}
          hoursTarget={data.user.hoursTarget}
          todayKey={todayKey}
          inOfficeNow={data.today.inOfficeNow}
          onSelectDate={selectDate}
          onCorrect={openCorrectDay}
        />
      )}

      {selectedDaySummary && (
        <AdminCorrectDayModal
          open={correctOpen}
          onClose={() => setCorrectOpen(false)}
          userId={userId}
          dayKey={selectedDaySummary.dayKey}
          timezone={data.user.timezone}
          officeSsids={officeSsids}
          visits={selectedDaySummary.visits}
          onChanged={() => void load(monthKey, selectedDate)}
        />
      )}

      <MonthlyReportSection
        monthKey={monthKey}
        timezone={data.user.timezone}
        hoursTarget={data.user.hoursTarget}
        monthlyProgress={data.monthlyProgress}
        dailyTrend={data.dailyTrend}
        visits={data.visits}
        pulse={data.pulse}
        selectedDate={selectedDate}
        onSelectDate={(date) => {
          if (date) selectDate(date);
        }}
        agentHealthLabel={agentHealthLabel}
        agentHealthDetail={`Expected agent ${data.serverAgentVersion}. Installed: ${installedVersionSummary}. ${data.pulse.pulsesLast24h} activity ticks in the last 24h (expected ~${data.pulse.expectedPulsesPerDay}).`}
        dayWorkspaceMode
        todayKey={todayKey}
      />

      <details id="diagnostics" className="card scroll-mt-20 overflow-hidden">
        <summary className="cursor-pointer list-none px-4 py-3 marker:content-none [&::-webkit-details-marker]:hidden">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-lg font-medium">Diagnostics</h3>
              <p className="text-sm text-muted">
                Full visit editor, agent activity, and presence timeline.
              </p>
            </div>
            <span className="rounded-md border border-[var(--border)] px-3 py-1.5 text-xs text-muted">
              Show / hide
            </span>
          </div>
        </summary>
        <div className="space-y-4 border-t border-[var(--border)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted">
              Prefer <span className="text-accent">Correct this day</span> above for quick fixes.
            </p>
            <ComplianceExportButton
              hrefBase={`/api/admin/users/${userId}/reports/export`}
              monthKey={monthKey}
              timezone={data.user.timezone}
              label="Download user report"
              fiscalYearStartMonth={fiscalYearStartMonth}
              fiscalYearEndMonth={fiscalYearEndMonth}
            />
          </div>
          <AdminVisitManager
            userId={userId}
            officeSsids={officeSsids}
            timezone={data.user.timezone}
            focusDay={selectedDate}
            onChanged={() => void load(monthKey, selectedDate)}
          />

      <section id="agent-activity" className="scroll-mt-20 rounded-lg border border-[var(--border)] p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-medium">Agent activity</h3>
          <div className="flex flex-wrap items-center gap-3">
            {data.user.agentDeregisteredAt ? (
              <span className="text-xs text-muted">
                Agent deregistered{" "}
                {new Date(data.user.agentDeregisteredAt).toLocaleString("en-IN", {
                  timeZone: data.user.timezone,
                })}
              </span>
            ) : (
              <button
                type="button"
                onClick={() => void deregisterAgent()}
                disabled={deregistering}
                className="text-xs text-red-400 hover:underline disabled:opacity-50"
              >
                {deregistering ? "Deregistering..." : "Deregister agent"}
              </button>
            )}
            <span className="text-xs text-muted">
              Expected agent version: {data.serverAgentVersion}
            </span>
          </div>
        </div>
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          <div className="sm:col-span-2 border-l-4 border-l-[var(--pwc-orange)] pl-3">
            <p className="text-sm font-medium text-accent">Sync and presence times</p>
            <p className="mt-1 text-xs text-muted">
              Each row is a different stored event, with its own timestamp.
            </p>
            <dl className="mt-2 grid gap-2 sm:grid-cols-2">
              <div>
                <dt className="text-muted">Last successful server sync</dt>
                <dd>
                  {data.agentStatus.lastSuccessfulSync ? (
                    <>
                      <span className="tabular-nums">
                        {formatStamp(
                          data.agentStatus.lastSuccessfulSync.at,
                          data.user.timezone,
                        )}
                      </span>
                      <span className="mt-0.5 block text-xs text-muted">
                        {data.agentStatus.lastSuccessfulSync.triggerLabel ??
                          "Sync batch (no trigger stored)"}
                        {data.agentStatus.lastSuccessfulSync.serialNumber
                          ? ` · laptop ${data.agentStatus.lastSuccessfulSync.serialNumber}`
                          : ""}
                      </span>
                    </>
                  ) : (
                    <span className="text-muted">None recorded</span>
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-muted">Last device contact</dt>
                <dd className="tabular-nums">
                  {data.agentStatus.lastDeviceContactAt
                    ? formatStamp(data.agentStatus.lastDeviceContactAt, data.user.timezone)
                    : "None yet"}
                </dd>
              </div>
              <div>
                <dt className="text-muted">Last Wi-Fi/presence sample</dt>
                <dd>
                  {data.agentStatus.lastWifiSample ? (
                    <>
                      <span className="tabular-nums">
                        {formatStamp(data.agentStatus.lastWifiSample.at, data.user.timezone)}
                      </span>
                      <span className="mt-0.5 block text-xs text-muted">
                        {data.agentStatus.lastWifiSample.sourceLabel}
                      </span>
                      <span className="mt-1 block text-xs">
                        SSID:{" "}
                        <code className="break-all">
                          {data.agentStatus.lastWifiSample.ssid ?? "none"}
                        </code>
                        {" · "}
                        <span
                          className={
                            data.agentStatus.lastWifiSample.officeSsid
                              ? "rounded bg-[var(--pwc-orange-muted)] px-1.5 py-0.5 text-[var(--pwc-orange)]"
                              : ""
                          }
                        >
                          {officeSsidText(data.agentStatus.lastWifiSample.officeSsid)}
                        </span>
                        {" · "}
                        Stored in-office flag: {yesNo(data.agentStatus.lastWifiSample.storedInOffice)}
                      </span>
                    </>
                  ) : (
                    <span className="text-muted">None stored</span>
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-muted">Last activity tick</dt>
                <dd>
                  {data.agentStatus.lastActivityTick ? (
                    <>
                      <span className="tabular-nums">
                        {formatStamp(data.agentStatus.lastActivityTick.at, data.user.timezone)}
                      </span>
                      <span className="mt-1 block text-xs">
                        SSID:{" "}
                        <code className="break-all">
                          {data.agentStatus.lastActivityTick.ssid ?? "none"}
                        </code>
                        {" · "}
                        <span
                          className={
                            data.agentStatus.lastActivityTick.officeSsid
                              ? "rounded bg-[var(--pwc-orange-muted)] px-1.5 py-0.5 text-[var(--pwc-orange)]"
                              : ""
                          }
                        >
                          {officeSsidText(data.agentStatus.lastActivityTick.officeSsid)}
                        </span>
                        {" · "}
                        In office flag: {yesNo(data.agentStatus.lastActivityTick.inOffice)}
                      </span>
                    </>
                  ) : (
                    <span className="text-muted">None stored</span>
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-muted">Time since last activity tick</dt>
                <dd>
                  {data.agentStatus.lastActivityTick
                    ? formatPulseAge({
                        minutes: data.agentStatus.minutesSinceLastActivityTick,
                        lastPulseAt: data.agentStatus.lastActivityTick.at,
                        timezone: data.user.timezone,
                      })
                    : "No activity tick stored"}
                </dd>
              </div>
              <div>
                <dt className="text-muted">In office now</dt>
                <dd>
                  <span className="font-medium">{data.today.inOfficeNow ? "Yes" : "No"}</span>
                  <span className="mt-0.5 block text-xs text-muted">
                    {data.agentStatus.inOfficeNowRule}
                  </span>
                  {data.agentStatus.inOfficeNowSignal ? (
                    <span className="mt-1 block text-xs">
                      Signal used: {data.agentStatus.inOfficeNowSignal.sourceLabel},{" "}
                      {formatStamp(data.agentStatus.inOfficeNowSignal.at, data.user.timezone)}, SSID{" "}
                      <code className="break-all">
                        {data.agentStatus.inOfficeNowSignal.ssid ?? "none"}
                      </code>
                      ,{" "}
                      {data.agentStatus.inOfficeNowSignal.inOffice
                        ? "in the office"
                        : "not in the office"}
                      . {officeSsidText(data.agentStatus.inOfficeNowSignal.officeSsid)}.
                    </span>
                  ) : (
                    <span className="mt-1 block text-xs text-muted">
                      No live presence signal stored.
                    </span>
                  )}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-muted">Open office visit</dt>
                <dd>
                  {data.agentStatus.openVisit ? (
                    <>
                      <span className="tabular-nums">
                        Open since{" "}
                        {formatStamp(data.agentStatus.openVisit.startAt, data.user.timezone)}
                      </span>
                      <span className="mt-1 block text-xs">
                        {data.agentStatus.openVisit.sourceLabel}
                        {" · "}
                        SSID:{" "}
                        <code className="break-all">{data.agentStatus.openVisit.ssid ?? "none"}</code>
                        {" · "}
                        {officeSsidText(data.agentStatus.openVisit.officeSsid)}
                      </span>
                    </>
                  ) : (
                    <span className="text-muted">None</span>
                  )}
                </dd>
              </div>
            </dl>
          </div>
          <div>
            <dt className="text-muted">Agent uptime today</dt>
            <dd>{data.today.laptopActiveHours.toFixed(1)}h</dd>
          </div>
          {data.pulse.lastSignal && (
            <div className="sm:col-span-2">
              <dt className="text-muted">Last agent signal (stored fields)</dt>
              <dd className="font-mono text-xs">
                SSID: {data.pulse.lastSignal.ssid ?? "none"} · VPN gateway:{" "}
                {data.pulse.lastSignal.vpnGateway ?? "none"} · In office:{" "}
                {data.pulse.lastSignal.inOffice ? "yes" : "no"} · Source:{" "}
                {data.pulse.lastSignal.source}
              </dd>
            </div>
          )}
          <div>
            <dt className="text-muted">Registered laptops</dt>
            <dd>{data.devices.length}</dd>
          </div>
          {data.agentTracking && (
            <div className="sm:col-span-2">
              <dt className="flex items-center gap-1.5 text-muted">
                Tracking mode (this user)
                <MetricHelp
                  label="Tracking mode help"
                  tooltip="Events mode: 2-minute ticks stay on the laptop until end of day. This is not the live office clock. Local pulse interval is hardcoded on the agent."
                />
              </dt>
              <dd className="text-xs">
                Server: <span className="font-mono">{data.agentTracking.serverAgentMode}</span>
                {" · "}
                Report pulses:{" "}
                {data.agentTracking.signalSource === "activity_tick"
                  ? "sync activity ticks (new agent)"
                  : "legacy heartbeat rows"}
                {" · "}
                <Link href={ADMIN_SETTINGS_HREF.advancedAgent} className="text-accent hover:underline">
                  Agent mode
                </Link>
              </dd>
            </div>
          )}
          {data.apiHits && (
            <div>
              <dt className="text-muted">Agent API hits (all laptops)</dt>
              <dd>
                Today {data.apiHits.totals.day} · This month {data.apiHits.totals.month} · This
                year {data.apiHits.totals.year}
              </dd>
            </div>
          )}
          {data.dayDiagnostics && (
            <div className="sm:col-span-2">
              <dt className="flex items-center gap-1.5 text-muted">
                Selected day diagnostics ({data.dayDiagnostics.dayKey})
                <MetricHelp
                  label="Selected day diagnostics help"
                  tooltip="Counts uploaded ticks in that calendar day. Pulses 0 before tonight's flush is expected. Device contact can still update from an hourly health ping."
                />
              </dt>
              <dd className="text-xs space-y-1">
                <div>
                  First signal{" "}
                  {data.dayDiagnostics.firstSignalAt
                    ? new Date(data.dayDiagnostics.firstSignalAt).toLocaleString("en-IN", {
                        timeZone: data.user.timezone,
                      })
                    : "none"}{" "}
                  · Last{" "}
                  {data.dayDiagnostics.lastSignalAt
                    ? new Date(data.dayDiagnostics.lastSignalAt).toLocaleString("en-IN", {
                        timeZone: data.user.timezone,
                      })
                    : "none"}
                </div>
                <div>
                  Pulses {data.dayDiagnostics.pulseCount}
                  {data.dayDiagnostics.largestGapMinutes != null
                    ? ` · Largest gap ${data.dayDiagnostics.largestGapMinutes} min`
                    : ""}
                  {" · "}Office {data.dayDiagnostics.officeHours}h · Laptop active{" "}
                  {data.dayDiagnostics.laptopActiveHours}h · Transitions{" "}
                  {data.dayDiagnostics.officeTransitions}
                </div>
                <div>
                  API hits that day: {data.dayDiagnostics.apiHits.total}
                  {Object.keys(data.dayDiagnostics.apiHits.byRoute).length > 0
                    ? ` (${Object.entries(data.dayDiagnostics.apiHits.byRoute)
                        .map(([route, count]) => `${route} ${count}`)
                        .join(", ")})`
                    : ""}
                </div>
              </dd>
            </div>
          )}
          {data.serverAppUrl && (
            <div className="sm:col-span-2">
              <dt className="text-muted">Expected app URL (this deployment)</dt>
              <dd className="font-mono text-xs break-all">{data.serverAppUrl}</dd>
            </div>
          )}
          <div className="sm:col-span-2">
            <dt className="flex items-center gap-1.5 text-muted">
              Installed agent versions
              <MetricHelp
                label="Installed agent versions help"
                tooltip="Device version and last successful sync (often hourly health). Not a 2-minute trail. Last contact uses Agent health grace, not tick retention."
              />
            </dt>
            <dd>
              {data.devices.length === 0 ? (
                "No registered laptops"
              ) : (
                <ul className="mt-1 space-y-1">
                  {data.devices.map((device) => {
                    const version = describeDeviceAgentVersion(
                      device.agentScriptVersion,
                      device.agentVersionStale,
                    );
                    const deviceHits = data.apiHits?.byDevice.find(
                      (entry) => entry.deviceId === device.id,
                    )?.totals;
                    return (
                      <li key={device.id}>
                        <code>{device.serialNumber}</code>: {version.version}
                        <span
                          className={
                            version.state === "current" ? "text-green-400" : "text-accent"
                          }
                        >
                          {" "}
                          ({version.note})
                        </span>
                        {" · "}
                        last contact{" "}
                        {device.lastSeenAt
                          ? new Date(device.lastSeenAt).toLocaleString("en-IN", {
                              timeZone: data.user.timezone,
                            })
                          : "never"}
                        {device.agentApiUrl && (
                          <>
                            {" "}
                            · agent URL{" "}
                            <span
                              className={
                                data.serverAppUrl &&
                                device.agentApiUrl.replace(/\/$/, "") !==
                                  data.serverAppUrl.replace(/\/$/, "")
                                  ? "text-amber-400"
                                  : "text-green-400"
                              }
                            >
                              {device.agentApiUrl}
                            </span>
                            {data.serverAppUrl &&
                              device.agentApiUrl.replace(/\/$/, "") !==
                                data.serverAppUrl.replace(/\/$/, "") && (
                                <span className="text-amber-400"> (wrong server)</span>
                              )}
                          </>
                        )}
                        {device.agentVersionStale && (
                          <>
                            {" "}
                            <button
                              type="button"
                              title="Queues a one-shot clean reinstall on the laptop (reset local agent folder, reinstall from server). Agent 1.5.5+ required for push; older agents need zip reinstall once."
                              onClick={() => void pushDeviceAgentUpdate(device.id)}
                              disabled={
                                pushingDeviceId === device.id || device.forceAgentUpdate
                              }
                              className="text-xs text-accent hover:underline disabled:opacity-50"
                            >
                              {pushingDeviceId === device.id
                                ? "Pushing..."
                                : device.forceAgentUpdate
                                  ? "Update pending"
                                  : "Push update"}
                            </button>
                          </>
                        )}
                        {deviceHits && (
                          <>
                            {" "}
                            · API hits today {deviceHits.day}, month {deviceHits.month}, year{" "}
                            {deviceHits.year}
                          </>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              <p className="mt-2 text-xs text-muted">
                Last contact uses{" "}
                <Link href={ADMIN_SETTINGS_HREF.agentSync} className="text-accent hover:underline">
                  Agent health grace
                </Link>
                , not tick retention. It is the laptop reaching the server, not the activity tick.
              </p>
            </dd>
          </div>
        </dl>
      </section>

      <AdminPresenceTimeline
        userId={userId}
        timezone={data.user.timezone}
        selectedDate={selectedDate}
        lastUploadedTicks={data.pulse.recentPulses}
        retentionDays={data.heartbeatRetentionDays ?? 7}
      />

      <section className="card p-6">
        <h3 className="mb-3 flex flex-wrap items-center gap-1.5 text-sm font-medium">
          {selectedDate ? `Activity on ${selectedDate}` : "Recent activity (retention window)"}
          {data.agentTracking && (
            <span className="ml-2 font-normal text-muted">
              (
              {data.agentTracking.signalSource === "activity_tick"
                ? "activity ticks"
                : "heartbeats"}
              )
            </span>
          )}
          <MetricHelp
            label="Selected-day activity help"
            tooltip="Uploaded ticks for the selected day only. Empty before end-of-day flush. Kept for the diagnostic retention window. Enable Activity ticks on the Wi-Fi table for the same trail in context."
          />
        </h3>
        {data.heartbeats.length === 0 ? (
          <p className="text-sm text-muted">
            {selectedDate ? `No activity on ${selectedDate}.` : "No activity in range."}
          </p>
        ) : (
          <div className="max-h-48 overflow-y-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[var(--border)] text-left text-muted">
                  <th className="py-1 pr-2">Time</th>
                  <th className="py-1 pr-2">In office</th>
                  <th className="py-1 pr-2">SSID</th>
                  <th className="py-1">VPN gateway</th>
                </tr>
              </thead>
              <tbody>
                {data.heartbeats.map((h) => (
                  <tr key={h.id} className="border-b border-[var(--border)]">
                    <td className="py-1 pr-2">{new Date(h.recordedAt).toLocaleString("en-IN")}</td>
                    <td className="py-1 pr-2">{h.inOffice ? "Yes" : "No"}</td>
                    <td className="py-1 pr-2 font-mono">{h.ssid ?? "-"}</td>
                    <td className="py-1 font-mono">{h.vpnGateway ?? "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {data.lifecycleEvents && (
        <section className="card p-6">
          <h3 className="mb-3 text-sm font-medium">
            Agent install / uninstall history
            {selectedDate ? ` (${selectedDate})` : ""}
          </h3>
          {data.lifecycleEvents.length === 0 ? (
            <p className="text-sm text-muted">
              {selectedDate
                ? `No install or uninstall events on ${selectedDate}.`
                : "No install or uninstall events."}
            </p>
          ) : (
          <div className="max-h-48 overflow-y-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-[var(--border)] text-left text-muted">
                  <th className="py-1 pr-2">Time</th>
                  <th className="py-1 pr-2">Event</th>
                  <th className="py-1 pr-2">Serial</th>
                  <th className="py-1 pr-2">Source</th>
                  <th className="py-1">Details</th>
                </tr>
              </thead>
              <tbody>
                {data.lifecycleEvents.map((event) => (
                  <tr key={event.id} className="border-b border-[var(--border)]">
                    <td className="py-1 pr-2">
                      {new Date(event.createdAt).toLocaleString("en-IN")}
                    </td>
                    <td className="py-1 pr-2">{event.eventType}</td>
                    <td className="py-1 pr-2 font-mono">{event.serialNumber}</td>
                    <td className="py-1 pr-2">{event.source}</td>
                    <td className="py-1 font-mono text-[10px]">
                      {event.metadata
                        ? Object.entries(event.metadata)
                            .map(([k, v]) => `${k}=${String(v)}`)
                            .join(" ")
                        : "-"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          )}
        </section>
      )}
        </div>
      </details>

      <section id="account" className="card scroll-mt-20 p-6">
        <h3 className="mb-2 text-sm font-medium">Account</h3>
        <p className="mb-3 text-sm text-muted">
          Issue a temporary password if the user cannot sign in. Share it once; it is not stored in
          plain text.
        </p>
        <AdminResetPasswordButton userId={userId} userEmail={data.user.email} />
        <AdminUserProfileChangeForm
          userId={userId}
          currentName={data.user.name}
          currentEmail={data.user.email}
          openRequest={profileChangeOpenRequest}
          blocked={profileChangeBlocked}
          blockedMessage={profileChangeBlockedMessage}
        />
      </section>

      <AdminGrantComplianceExemption userId={userId} />

      <div className="space-y-4">
        <div>
          <h3 className="text-lg font-medium">Notifications and out of office</h3>
          <p className="mt-1 text-sm text-muted">
            Manage alert settings when the user cannot access the portal. Out-of-office days and
            non-work days (e.g. Sat/Sun) suppress all reminders.
          </p>
        </div>
        <OutOfOfficeSection adminUserId={userId} />
        <NotificationPrefsForm adminUserId={userId} />
      </div>

      <section className="card border-red-500/30 p-6">
        <h3 className="mb-2 text-lg font-medium text-red-400">Clear tracking data</h3>
        <p className="mb-4 text-sm text-muted">
          Clear agent activity records for a day, month, year, or custom range. Office visit
          records are kept for compliance and are not removed here. Deleting the user account
          removes everything permanently.
        </p>

        <div className="mb-4 grid gap-3 sm:grid-cols-2">
          <label className="text-sm">
            <span className="mb-1 block text-muted">What to clear</span>
            <select
              value={resetPeriod}
              onChange={(e) => setResetPeriod(e.target.value as ResetPeriod)}
              className="w-full rounded-lg border px-3 py-2 text-sm"
            >
              {(Object.keys(RESET_PERIOD_LABELS) as ResetPeriod[]).map((period) => (
                <option key={period} value={period}>
                  {RESET_PERIOD_LABELS[period]}
                </option>
              ))}
            </select>
          </label>

          {resetPeriod === "day" && (
            <label className="text-sm">
              <span className="mb-1 block text-muted">Day</span>
              <input
                type="date"
                value={resetDay}
                onChange={(e) => setResetDay(e.target.value)}
                className="picker-input w-full rounded-lg border px-3 py-2 text-sm"
              />
            </label>
          )}

          {resetPeriod === "month" && (
            <label className="text-sm">
              <span className="mb-1 block text-muted">Month</span>
              <input
                type="month"
                value={resetMonth}
                onChange={(e) => setResetMonth(e.target.value)}
                className="picker-input w-full rounded-lg border px-3 py-2 text-sm"
              />
            </label>
          )}

          {resetPeriod === "year" && (
            <label className="text-sm">
              <span className="mb-1 block text-muted">Year</span>
              <input
                type="number"
                min={2000}
                max={2100}
                placeholder="2026"
                value={resetYear}
                onChange={(e) => setResetYear(e.target.value)}
                className="w-full rounded-lg border px-3 py-2 text-sm"
              />
            </label>
          )}

          {resetPeriod === "custom" && (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm">
                <span className="mb-1 block text-muted">From</span>
                <input
                  type="date"
                  value={resetFrom}
                  onChange={(e) => setResetFrom(e.target.value)}
                  className="picker-input w-full rounded-lg border px-3 py-2 text-sm"
                />
              </label>
              <label className="text-sm">
                <span className="mb-1 block text-muted">To</span>
                <input
                  type="date"
                  value={resetTo}
                  onChange={(e) => setResetTo(e.target.value)}
                  className="picker-input w-full rounded-lg border px-3 py-2 text-sm"
                />
              </label>
            </div>
          )}
        </div>

        {resetPeriod === "all" && (
          <div className="mb-3 flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2">
              <input
                type="radio"
                checked={resetScope === "tracking"}
                onChange={() => setResetScope("tracking")}
              />
              Tracking only (visits + activity)
            </label>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                checked={resetScope === "all"}
                onChange={() => setResetScope("all")}
              />
              All agent data (+ tokens + devices)
            </label>
          </div>
        )}

        <p className="mb-3 text-sm text-muted">
          Will clear: <span className="text-foreground">{describeResetRange(resetRange)}</span>
          {resetPeriod !== "all" && " (visits and activity only, tokens and devices are kept)"}
        </p>

        <input
          type="text"
          placeholder="Type RESET to confirm"
          value={resetConfirm}
          onChange={(e) => setResetConfirm(e.target.value)}
          className="mb-3 w-full max-w-xs rounded-lg border px-3 py-2 text-sm"
        />
        <div className="flex flex-wrap gap-3">
          <button type="button" onClick={handleReset} className="btn-secondary px-4 py-2 text-sm">
            Clear data
          </button>
          <button
            type="button"
            onClick={handleDeleteUser}
            className="rounded-lg border border-red-500/50 px-4 py-2 text-sm text-red-400 hover:bg-red-500/10"
          >
            Delete user account
          </button>
        </div>
        {resetMessage && <p className="mt-3 text-sm text-green-400">{resetMessage}</p>}
        {actionError && <p className="mt-3 text-sm text-red-400">{actionError}</p>}
      </section>
    </div>
  );
}

