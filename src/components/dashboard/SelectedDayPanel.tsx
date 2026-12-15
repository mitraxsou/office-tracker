"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { DashboardMiniStat } from "@/components/dashboard/DashboardMiniStat";
import { VisitList } from "@/components/VisitList";
import { dayCorrectionIssueType, type UserDayDetail } from "@/lib/day-detail-types";
import { datetimeInTimezone } from "@/lib/timezone-dates";
import { formatHours, formatTime } from "@/lib/visits";

const HH_MM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function formatDayHeading(dayKey: string): string {
  const [y, m, d] = dayKey.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}

type DayDetailState = {
  detail: UserDayDetail | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
};

/** Loads the Today-style summary for a past day. Pass null to idle. */
export function useSelectedDayDetail(dayKey: string | null): DayDetailState {
  const [detail, setDetail] = useState<UserDayDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!dayKey) {
      setDetail(null);
      setError(null);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    fetch(`/api/user/day?day=${encodeURIComponent(dayKey)}`, { signal: controller.signal })
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error ?? "Failed to load this day");
        setDetail(json.detail as UserDayDetail);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setDetail(null);
        setError(err instanceof Error ? err.message : "Failed to load this day");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [dayKey, nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  return { detail, loading, error, reload };
}

export function SelectedDayStatsGrid({
  dayKey,
  state,
  timezone,
}: {
  dayKey: string;
  state: DayDetailState;
  timezone: string;
}) {
  const { detail, loading, error } = state;

  if (error) {
    return (
      <div className="min-w-0 flex-1">
        <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-400">{error}</p>
      </div>
    );
  }
  if (!detail || detail.dayKey !== dayKey) {
    return (
      <div className="min-w-0 flex-1" aria-busy={loading}>
        <div className="h-32 animate-pulse rounded-lg bg-[var(--border)]/30" />
      </div>
    );
  }

  const shortBy = Math.max(0, detail.hoursTarget - detail.totalHours);
  const firstIn = detail.firstCheckIn ? new Date(detail.firstCheckIn) : null;
  const lastOut = detail.lastCheckOut ? new Date(detail.lastCheckOut) : null;

  return (
    <div className="min-w-0 flex-1" aria-busy={loading}>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <DashboardMiniStat
          label="Office hours"
          value={`${formatHours(detail.totalHours)} / ${formatHours(detail.hoursTarget)}`}
          tone={detail.metTarget ? "success" : detail.visited ? "warning" : "muted"}
        />
        <DashboardMiniStat
          label="Office visit"
          value={detail.visited ? "Yes" : "No"}
          tone={detail.visited ? "success" : "muted"}
          tooltip="Any office time on a day counts as an office visit, whether or not the daily hours target was met."
        />
        <DashboardMiniStat
          label="Hours target"
          value={detail.metTarget ? "Met" : detail.visited ? `${formatHours(shortBy)} short` : "Not met"}
          tone={detail.metTarget ? "success" : detail.visited ? "warning" : "muted"}
          tooltip="Tracked separately from office visits. An under-target day still counts as visited."
        />
        <DashboardMiniStat
          label="First check-in"
          value={firstIn ? formatTime(firstIn, timezone) : "None"}
          tone={firstIn ? "success" : "muted"}
        />
        <DashboardMiniStat
          label="Last check-out"
          value={lastOut ? formatTime(lastOut, timezone) : "None"}
          tone={lastOut ? "neutral" : "muted"}
        />
        <DashboardMiniStat
          label="Visits"
          value={String(detail.visits.length)}
          tone={detail.visits.length > 0 ? "neutral" : "muted"}
        />
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <DashboardMiniStat
          label="Agent uptime"
          value={formatHours(detail.laptopActiveHours)}
          tooltip="Time your laptop was on with the My Office Pulse agent running that day."
        />
        <DashboardMiniStat
          label="Pending requests"
          value={String(detail.pendingManualRequests.length + detail.openCorrectionRequests.length)}
          tone={
            detail.pendingManualRequests.length + detail.openCorrectionRequests.length > 0
              ? "warning"
              : "muted"
          }
        />
      </div>
    </div>
  );
}

type CorrectionMode = "markDay" | "addTime" | "other";

function defaultEndHHMM(startHHMM: string, hoursTarget: number): string {
  const [h, m] = startHHMM.split(":").map(Number);
  const total = Math.min(23 * 60 + 59, h * 60 + m + Math.round(hoursTarget * 60));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}

export function SelectedDayCorrections({
  dayKey,
  state,
  timezone,
  officeStartTime,
}: {
  dayKey: string;
  state: DayDetailState;
  timezone: string;
  officeStartTime: string;
}) {
  const { detail, reload } = state;
  const hoursTarget = detail?.hoursTarget ?? 5;
  const visited = detail?.visited ?? false;
  const startDefault = HH_MM_RE.test(officeStartTime) ? officeStartTime : "09:30";

  const [mode, setMode] = useState<CorrectionMode>("markDay");
  const [startTime, setStartTime] = useState(startDefault);
  const [endTime, setEndTime] = useState(() => defaultEndHHMM(startDefault, hoursTarget));
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Reset the form whenever a different day is opened.
  useEffect(() => {
    setMode("markDay");
    setStartTime(startDefault);
    setEndTime(defaultEndHHMM(startDefault, hoursTarget));
    setNote("");
    setError(null);
    setSuccess(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dayKey]);

  // A day that already has office time cannot be "marked visited" again.
  const modes = useMemo(() => {
    const all: Array<{ id: CorrectionMode; label: string }> = [
      { id: "markDay", label: "Mark day visited" },
      { id: "addTime", label: "Add missed time" },
      { id: "other", label: "Something else" },
    ];
    return visited ? all.filter((m) => m.id !== "markDay") : all;
  }, [visited]);

  useEffect(() => {
    if (!modes.some((m) => m.id === mode)) setMode(modes[0].id);
  }, [modes, mode]);

  async function submit() {
    setError(null);
    setSuccess(null);
    const trimmed = note.trim();

    setSubmitting(true);
    try {
      if (mode === "markDay") {
        const res = await fetch("/api/visits", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: "markDays",
            dayKeys: [dayKey],
            message: trimmed || null,
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          setError(json.error ?? "Failed to submit request");
          return;
        }
        setSuccess("Sent to admin. This day counts as an office visit once approved.");
      } else if (mode === "addTime") {
        if (!HH_MM_RE.test(startTime) || !HH_MM_RE.test(endTime)) {
          setError("Enter both a check-in and a check-out time.");
          return;
        }
        if (endTime <= startTime) {
          setError("Check-out must be after check-in.");
          return;
        }
        const [sh, sm] = startTime.split(":").map(Number);
        const [eh, em] = endTime.split(":").map(Number);
        const startAt = datetimeInTimezone(dayKey, sh, sm, timezone);
        const endAt = datetimeInTimezone(dayKey, eh, em, timezone);
        const res = await fetch("/api/visits", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            startAt: startAt.toISOString(),
            endAt: endAt.toISOString(),
            message: trimmed || null,
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          setError(json.error ?? "Failed to submit request");
          return;
        }
        setSuccess("Sent to admin. The time is added to this day once approved.");
      } else {
        if (trimmed.length < 5) {
          setError("Describe the issue in at least 5 characters.");
          return;
        }
        const res = await fetch("/api/visits/report", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: `[${dayKey}] ${trimmed}`,
            issueType: dayCorrectionIssueType(dayKey),
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          setError(json.error ?? "Failed to submit request");
          return;
        }
        setSuccess("Sent to admin. Track it under Reports, Corrections.");
      }
      setNote("");
      reload();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4 border-t border-[var(--border)] px-4 py-4 sm:px-5">
      <div>
        <h2 className="text-sm font-medium">Visits on {formatDayHeading(dayKey)}</h2>
        {detail ? (
          <div className="mt-2">
            <VisitList
              visits={detail.visits}
              timezone={timezone}
              onActionComplete={reload}
            />
          </div>
        ) : (
          <p className="mt-2 text-sm text-muted">Loading...</p>
        )}
      </div>

      {detail && detail.pendingManualRequests.length > 0 && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs">
          <p className="font-medium text-amber-300">Waiting for admin approval</p>
          <ul className="mt-1 space-y-0.5 text-muted">
            {detail.pendingManualRequests.map((r) => (
              <li key={r.id}>
                {formatTime(new Date(r.startAt), timezone)} -{" "}
                {r.endAt ? formatTime(new Date(r.endAt), timezone) : "open"}
                {r.message ? ` · ${r.message}` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}

      {detail && detail.openCorrectionRequests.length > 0 && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs">
          <p className="font-medium text-amber-300">Open correction requests</p>
          <ul className="mt-1 space-y-0.5 text-muted">
            {detail.openCorrectionRequests.map((r) => (
              <li key={r.id}>{r.message}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="rounded-lg border border-[var(--border)] bg-[var(--background)] p-3">
        <p className="text-sm font-medium">Request a correction for this day</p>
        <p className="mt-0.5 text-xs text-muted">
          Requests go to an admin and only change this day after approval.
        </p>

        <div
          className="mt-3 flex flex-wrap gap-1"
          role="tablist"
          aria-label="Correction type"
        >
          {modes.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={mode === item.id}
              onClick={() => {
                setMode(item.id);
                setError(null);
                setSuccess(null);
              }}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                mode === item.id
                  ? "bg-[var(--pwc-orange-muted)] text-accent"
                  : "text-muted hover:text-foreground"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="mt-3 space-y-3">
          {mode === "markDay" && (
            <p className="text-xs text-muted">
              Counts {formatDayHeading(dayKey)} as an office visit: a {hoursTarget}h visit starting at{" "}
              {startDefault}.
            </p>
          )}

          {mode === "addTime" && (
            <div className="flex flex-wrap items-end gap-3">
              <label className="text-xs text-muted">
                Check-in
                <input
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  className="mt-1 block rounded-lg border border-[var(--border)] bg-transparent px-3 py-1.5 text-sm text-[var(--foreground)]"
                />
              </label>
              <label className="text-xs text-muted">
                Check-out
                <input
                  type="time"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  className="mt-1 block rounded-lg border border-[var(--border)] bg-transparent px-3 py-1.5 text-sm text-[var(--foreground)]"
                />
              </label>
              <p className="pb-2 text-xs text-muted">Timezone: {timezone}</p>
            </div>
          )}

          <label className="block text-xs text-muted">
            {mode === "other" ? "What needs correcting?" : "Note for admin (optional)"}
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              maxLength={500}
              placeholder={
                mode === "other"
                  ? "e.g. Agent was offline, I was in office 10am to 4pm"
                  : "e.g. Worked from the Pune office, laptop was off"
              }
              className="mt-1 w-full rounded-lg border border-[var(--border)] bg-transparent px-3 py-2 text-sm text-[var(--foreground)]"
            />
          </label>

          {error && (
            <p className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-400">{error}</p>
          )}
          {success && (
            <p className="rounded-lg bg-green-500/10 px-3 py-2 text-sm text-green-400">
              {success}
            </p>
          )}

          <button
            type="button"
            disabled={submitting}
            onClick={() => void submit()}
            className="btn-primary px-4 py-2 text-sm disabled:opacity-50"
          >
            {submitting ? "Submitting..." : "Submit for approval"}
          </button>
        </div>
      </div>
    </div>
  );
}
