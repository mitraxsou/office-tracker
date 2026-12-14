"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { adminApi } from "@/components/admin-locations-api";
import { officesNeedingCity, type AdminLocationRow } from "@/lib/planner/admin-ui-helpers";
import { UNASSIGNED_LOCATION_NAME } from "@/lib/planner/office-points";

type SyncCounts = {
  create: number;
  update: number;
  adopt: number;
  deactivate: number;
  reactivate: number;
  unchanged: number;
  skipped: number;
};

type LastRun = {
  at: string;
  source: string;
  status: string;
  message: string;
  counts: SyncCounts | null;
  needsCity: number;
  actorEmail: string | null;
};

type Report = {
  status: string;
  message: string;
  dryRun: boolean;
  counts: SyncCounts | null;
  changes: string[];
  needsCity: number;
};

function formatTime(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(new Date(value));
}

function countsLine(counts: SyncCounts | null): string {
  if (!counts) return "";
  return `${counts.create} new, ${counts.update} updated, ${counts.adopt} adopted, ${counts.deactivate} deactivated, ${counts.reactivate} reactivated, ${counts.unchanged} unchanged`;
}

function CityPicker({
  officeId,
  officeName,
  addressLabel,
  cities,
  onAssigned,
  onError,
}: {
  officeId: string;
  officeName: string;
  addressLabel: string | null;
  cities: Array<{ id: string; name: string }>;
  onAssigned: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [cityId, setCityId] = useState("");
  const [saving, setSaving] = useState(false);

  async function assign() {
    if (!cityId) return onError("Choose a city first");
    setSaving(true);
    const result = await adminApi(`/api/admin/offices/${officeId}`, "PATCH", { locationId: cityId });
    setSaving(false);
    if (!result.ok) return onError(result.error);
    onAssigned(`${officeName} was assigned to ${cities.find((c) => c.id === cityId)?.name ?? "the city"}.`);
  }

  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
      <div className="min-w-0">
        <span className="font-medium">{officeName}</span>
        {addressLabel && <span className="ml-2 text-xs text-muted">{addressLabel}</span>}
      </div>
      <div className="flex items-center gap-2">
        <select
          value={cityId}
          onChange={(e) => setCityId(e.target.value)}
          aria-label={`City for ${officeName}`}
          className="rounded-lg border px-2 py-1.5 text-sm"
        >
          <option value="">Choose a city</option>
          {cities.map((city) => (
            <option key={city.id} value={city.id}>
              {city.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={assign}
          disabled={saving || !cityId}
          className="btn-primary px-3 py-1.5 text-xs disabled:opacity-50"
        >
          {saving ? "Saving..." : "Assign city"}
        </button>
      </div>
    </li>
  );
}

export function AdminOfficePresenceSync({ locations }: { locations: AdminLocationRow[] }) {
  const router = useRouter();
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [lastRun, setLastRun] = useState<LastRun | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState<"preview" | "sync" | "force" | null>(null);
  const [needsForce, setNeedsForce] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const needsCity = officesNeedingCity(locations);
  const cities = locations
    .filter(
      (location) =>
        location.active && location.name.trim().toLowerCase() !== UNASSIGNED_LOCATION_NAME.toLowerCase(),
    )
    .map(({ id, name }) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));

  async function loadStatus() {
    const result = await adminApi<{ configured: boolean; lastRun: LastRun | null }>(
      "/api/admin/offices-sync",
      "GET",
    );
    if (!result.ok) return;
    setConfigured(result.data.configured);
    setLastRun(result.data.lastRun);
  }

  useEffect(() => {
    void loadStatus();
  }, []);

  async function run(mode: "preview" | "sync" | "force") {
    setBusy(mode);
    setError(null);
    setNotice(null);
    setNeedsForce(false);
    const result = await adminApi<{ report: Report }>("/api/admin/offices-sync", "POST", {
      dryRun: mode === "preview",
      force: mode === "force",
    });
    setBusy(null);
    if (!result.ok) {
      setError(result.error);
      // A refused apply (guardrail) can be overridden on purpose.
      setNeedsForce(mode === "sync" && /Use force to apply anyway/.test(result.error));
      void loadStatus();
      return;
    }
    setReport(result.data.report);
    if (mode !== "preview") {
      setNotice(result.data.report.message);
      void loadStatus();
      router.refresh();
    }
  }

  return (
    <section id="office-presence-sync" className="card scroll-mt-header p-6">
      <h2 className="text-lg font-medium">Office Presence sync</h2>
      <p className="mb-4 mt-1 text-sm text-muted">
        Office name, position, radius and points per office come from Office Presence once a day.
        Synced offices are read-only here. Only the city can be changed, and the sync never
        overwrites it. Offices are never deleted.
      </p>

      {error && (
        <p role="alert" className="mb-3 rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-2 text-sm text-red-300">
          {error}
        </p>
      )}
      {notice && (
        <p className="mb-3 rounded-lg border border-green-500/40 bg-green-500/10 px-4 py-2 text-sm text-green-300">
          {notice}
        </p>
      )}

      {configured === false && (
        <p className="mb-3 text-sm text-muted">
          Not configured on this environment (OFFICE_PRESENCE_EXPORT_SECRET is not set).
        </p>
      )}

      <div className="mb-3 text-sm">
        <span className="text-muted">Last run: </span>
        {lastRun ? (
          <span>
            {formatTime(lastRun.at)} ({lastRun.source === "cron" ? "daily job" : lastRun.actorEmail ?? "admin"}),{" "}
            {lastRun.status}
            {lastRun.counts ? `: ${countsLine(lastRun.counts)}` : ""}
            {lastRun.counts === null && lastRun.message ? `: ${lastRun.message}` : ""}
          </span>
        ) : (
          <span className="text-muted">No run recorded yet</span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => run("preview")}
          disabled={busy !== null}
          className="btn-secondary px-4 py-2 text-sm disabled:opacity-50"
        >
          {busy === "preview" ? "Checking..." : "Preview"}
        </button>
        <button
          type="button"
          onClick={() => run("sync")}
          disabled={busy !== null}
          className="btn-primary px-4 py-2 text-sm disabled:opacity-50"
        >
          {busy === "sync" ? "Syncing..." : "Sync now"}
        </button>
        {needsForce && (
          <button
            type="button"
            onClick={() => {
              if (confirm("Apply this sync even though the safety check refused it?")) void run("force");
            }}
            disabled={busy !== null}
            className="btn-secondary px-4 py-2 text-sm disabled:opacity-50"
          >
            {busy === "force" ? "Syncing..." : "Apply anyway"}
          </button>
        )}
      </div>

      {report && (
        <div className="mt-4 rounded-lg border border-[var(--border)] p-4 text-sm">
          <p className="font-medium">{report.dryRun ? "Preview (nothing was written)" : "Result"}</p>
          <p className="mt-1 text-muted">{report.message}</p>
          {report.changes.length > 0 ? (
            <ul className="mt-2 list-disc space-y-0.5 pl-5">
              {report.changes.map((line, index) => (
                <li key={`${index}:${line}`}>{line}</li>
              ))}
            </ul>
          ) : (
            report.status !== "not_configured" && <p className="mt-2 text-muted">No changes.</p>
          )}
        </div>
      )}

      <div className="mt-6">
        <h3 className="font-medium">Needs a city</h3>
        {needsCity.length === 0 ? (
          <p className="mt-1 text-sm text-muted">No synced office is waiting for a city.</p>
        ) : (
          <>
            <p className="mt-1 text-sm text-muted">
              These offices could not be matched to a city from their address. Pick one once.
            </p>
            <ul className="mt-2 divide-y divide-[var(--border)]">
              {needsCity.map(({ office, addressLabel }) => (
                <CityPicker
                  key={office.id}
                  officeId={office.id}
                  officeName={office.name}
                  addressLabel={addressLabel}
                  cities={cities}
                  onAssigned={(message) => {
                    setError(null);
                    setNotice(message);
                    router.refresh();
                  }}
                  onError={(message) => {
                    setNotice(null);
                    setError(message);
                  }}
                />
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}
