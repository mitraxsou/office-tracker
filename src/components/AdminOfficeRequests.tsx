"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { adminApi } from "@/components/admin-locations-api";
import {
  buildApproveRequestBody,
  buildRejectRequestBody,
} from "@/lib/planner/admin-ui-helpers";
import { MAX_ADMIN_NOTE_LENGTH, MAX_POINTS_PER_DAY } from "@/lib/planner/office-validation";

type StatusFilter = "open" | "approved" | "rejected" | "all";

type OfficeRequestRow = {
  id: string;
  name: string;
  locationName: string;
  status: string;
  adminNote: string | null;
  createdAt: string;
  reviewedAt: string | null;
  user: { id: string; email: string; name: string | null };
  reviewedBy: { id: string; email: string; name: string | null } | null;
};

type LocationOption = { id: string; name: string; pointsPerDay: number };

function ReviewPanel({
  request,
  locations,
  onDone,
}: {
  request: OfficeRequestRow;
  locations: LocationOption[];
  onDone: () => void;
}) {
  const [mode, setMode] = useState<"existing" | "new">(locations.length > 0 ? "existing" : "new");
  const [locationId, setLocationId] = useState(
    (
      locations.find((l) => l.name.toLowerCase() === request.locationName.trim().toLowerCase()) ??
      locations[0]
    )?.id ?? "",
  );
  const [newLocationName, setNewLocationName] = useState(request.locationName);
  const [newLocationPoints, setNewLocationPoints] = useState("1");
  const [officeName, setOfficeName] = useState("");
  const [adminNote, setAdminNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function approve() {
    setError(null);
    const body = buildApproveRequestBody({
      mode,
      locationId,
      newLocationName,
      newLocationPoints,
      officeName,
      adminNote,
    });
    if (!body.ok) {
      setError(body.error);
      return;
    }
    setBusy(true);
    const result = await adminApi(`/api/admin/office-requests/${request.id}`, "POST", body.value);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    onDone();
  }

  async function reject() {
    setError(null);
    const body = buildRejectRequestBody(adminNote);
    if (!body.ok) {
      setError(body.error);
      return;
    }
    if (!confirm(`Reject the request for ${request.name}?`)) return;
    setBusy(true);
    const result = await adminApi(`/api/admin/office-requests/${request.id}`, "POST", body.value);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    onDone();
  }

  return (
    <div className="mt-3 space-y-3 border-t border-[var(--border)] pt-3">
      <fieldset className="space-y-2">
        <legend className="text-xs font-medium uppercase tracking-wide text-muted">Location</legend>
        <div className="flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name={`mode-${request.id}`}
              checked={mode === "existing"}
              disabled={locations.length === 0}
              onChange={() => setMode("existing")}
            />
            Use an existing location
          </label>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name={`mode-${request.id}`}
              checked={mode === "new"}
              onChange={() => setMode("new")}
            />
            Create a new location
          </label>
        </div>

        {mode === "existing" ? (
          <label className="block text-sm">
            <span className="text-muted">Location</span>
            <select
              value={locationId}
              onChange={(e) => setLocationId(e.target.value)}
              className="mt-1 w-full max-w-sm rounded-lg border px-3 py-2"
            >
              {locations.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name} ({location.pointsPerDay} {location.pointsPerDay === 1 ? "point" : "points"})
                </option>
              ))}
            </select>
          </label>
        ) : (
          <div className="flex flex-wrap gap-3">
            <label className="block min-w-[12rem] flex-1 text-sm">
              <span className="text-muted">New location name</span>
              <input
                type="text"
                value={newLocationName}
                onChange={(e) => setNewLocationName(e.target.value)}
                className="mt-1 w-full rounded-lg border px-3 py-2"
              />
            </label>
            <label className="block text-sm">
              <span className="text-muted">Points per day</span>
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={MAX_POINTS_PER_DAY}
                step={1}
                value={newLocationPoints}
                onChange={(e) => setNewLocationPoints(e.target.value)}
                className="mt-1 w-28 rounded-lg border px-3 py-2"
              />
            </label>
          </div>
        )}
      </fieldset>

      <label className="block text-sm">
        <span className="text-muted">Office name (optional, defaults to the requested name)</span>
        <input
          type="text"
          value={officeName}
          onChange={(e) => setOfficeName(e.target.value)}
          placeholder={request.name}
          className="mt-1 w-full max-w-sm rounded-lg border px-3 py-2"
        />
      </label>

      <label className="block text-sm">
        <span className="text-muted">Admin note (optional)</span>
        <textarea
          value={adminNote}
          onChange={(e) => setAdminNote(e.target.value)}
          maxLength={MAX_ADMIN_NOTE_LENGTH}
          rows={2}
          className="mt-1 w-full rounded-lg border px-3 py-2 text-sm"
        />
      </label>

      {error && <p className="text-sm text-red-400">{error}</p>}

      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={approve} disabled={busy} className="btn-primary px-3 py-1.5 text-sm disabled:opacity-50">
          {busy ? "Saving..." : "Approve request"}
        </button>
        <button type="button" onClick={reject} disabled={busy} className="btn-secondary px-3 py-1.5 text-sm disabled:opacity-50">
          Reject request
        </button>
      </div>
    </div>
  );
}

export function AdminOfficeRequests({ locations }: { locations: LocationOption[] }) {
  const router = useRouter();
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("open");
  const [requests, setRequests] = useState<OfficeRequestRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reviewingId, setReviewingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const result = await adminApi<{ requests?: OfficeRequestRow[] }>(
      `/api/admin/office-requests?status=${statusFilter}`,
      "GET",
    );
    setLoading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setRequests(result.data.requests ?? []);
  }, [statusFilter]);

  useEffect(() => {
    load();
  }, [load]);

  function handleDone() {
    setReviewingId(null);
    load();
    router.refresh();
  }

  return (
    <section id="office-requests" className="card scroll-mt-header p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-medium">Office requests</h2>
          <p className="text-sm text-muted">
            People ask for an office that is not in the list. Approving creates the office.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {(["open", "approved", "rejected", "all"] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => {
                setStatusFilter(s);
                setReviewingId(null);
              }}
              className={`rounded-lg px-3 py-1.5 text-xs capitalize ${
                statusFilter === s
                  ? "bg-[var(--pwc-orange)]/20 font-medium text-accent"
                  : "text-muted hover:bg-[var(--border)]"
              }`}
            >
              {s}
            </button>
          ))}
        </div>
      </div>

      {loading && <p className="text-sm text-muted">Loading...</p>}
      {error && <p className="text-sm text-red-400">{error}</p>}
      {!loading && !error && requests.length === 0 && (
        <p className="text-sm text-muted">No requests in this filter.</p>
      )}

      <ul className="space-y-4">
        {requests.map((r) => (
          <li key={r.id} className="rounded-lg border border-[var(--border)] p-4 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-medium">
                  {r.name} <span className="font-normal text-muted">in {r.locationName}</span>
                </p>
                <p className="mt-1 text-muted">
                  <Link href={`/admin/reports/users/${r.user.id}`} className="text-accent hover:underline">
                    {r.user.name ?? r.user.email}
                  </Link>{" "}
                  ({r.user.email})
                </p>
                <p className="mt-1 text-xs text-muted">
                  Requested {new Date(r.createdAt).toLocaleString("en-IN")}
                  {r.reviewedAt && (
                    <>
                      {" "}
                      | {r.status} {new Date(r.reviewedAt).toLocaleString("en-IN")}
                      {r.reviewedBy && ` by ${r.reviewedBy.email}`}
                    </>
                  )}
                </p>
                {r.adminNote && <p className="mt-1 text-xs text-muted">Admin note: {r.adminNote}</p>}
              </div>
              <span
                className={`rounded px-2 py-0.5 text-xs capitalize ${
                  r.status === "open"
                    ? "badge-pending"
                    : r.status === "approved"
                      ? "badge-met"
                      : "bg-[var(--border)] text-muted"
                }`}
              >
                {r.status}
              </span>
            </div>

            {r.status === "open" &&
              (reviewingId === r.id ? (
                <>
                  <ReviewPanel request={r} locations={locations} onDone={handleDone} />
                  <button
                    type="button"
                    onClick={() => setReviewingId(null)}
                    className="mt-2 text-xs text-muted hover:underline"
                  >
                    Cancel review
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setReviewingId(r.id)}
                  className="mt-3 text-xs text-accent hover:underline"
                >
                  Review request
                </button>
              ))}
          </li>
        ))}
      </ul>
    </section>
  );
}
