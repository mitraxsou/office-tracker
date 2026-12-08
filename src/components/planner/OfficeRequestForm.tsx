"use client";

import { useCallback, useEffect, useState } from "react";
import { plannerFetch } from "@/components/planner/planner-shared";

type OfficeRequest = {
  id: string;
  name: string;
  locationName: string;
  status: string;
  adminNote: string | null;
  createdAt: string;
};

const STATUS_LABELS: Record<string, string> = {
  open: "Waiting for review",
  approved: "Approved",
  rejected: "Declined",
};

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" }).format(date);
}

/**
 * "Request a new office": posts to /api/planner/office-requests and lists the user's own
 * requests with their status. An admin adds the office, then it shows in the office pickers.
 */
export function OfficeRequestForm() {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [city, setCity] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [requests, setRequests] = useState<OfficeRequest[]>([]);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    const result = await plannerFetch<{ requests: OfficeRequest[] }>("/api/planner/office-requests");
    if (result.ok) setRequests(result.data.requests);
    setLoaded(true);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await plannerFetch("/api/planner/office-requests", {
        method: "POST",
        body: { name, locationName: city },
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setMessage("Request sent. An admin will add the office, then you can pick it in the planner.");
      setName("");
      setCity("");
      setOpen(false);
      await load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="office-request-heading" className="card p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="office-request-heading" className="text-lg font-medium">
          Office not listed?
        </h2>
        {!open && (
          <button
            type="button"
            onClick={() => {
              setOpen(true);
              setMessage(null);
            }}
            className="btn-secondary px-3 py-1.5 text-sm"
          >
            Request a new office
          </button>
        )}
      </div>

      {open && (
        <form onSubmit={submit} className="mt-3 max-w-md space-y-3">
          <label className="block text-sm text-muted" htmlFor="office-request-name">
            Office name
            <input
              id="office-request-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={120}
              required
              placeholder="For example Pune Baner"
              className="mt-1 w-full rounded-lg border px-3 py-2 text-sm"
            />
          </label>
          <label className="block text-sm text-muted" htmlFor="office-request-city">
            City
            <input
              id="office-request-city"
              type="text"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              maxLength={80}
              required
              placeholder="For example Pune"
              className="mt-1 w-full rounded-lg border px-3 py-2 text-sm"
            />
          </label>
          {error && (
            <p role="alert" className="text-sm text-red-400">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busy || !name.trim() || !city.trim()}
              className="btn-primary px-4 py-2 text-sm disabled:opacity-50"
            >
              {busy ? "Sending..." : "Send request"}
            </button>
            <button type="button" onClick={() => setOpen(false)} className="btn-secondary px-4 py-2 text-sm">
              Cancel
            </button>
          </div>
        </form>
      )}

      {message && !open && (
        <p role="status" className="mt-3 text-sm text-green-500">
          {message}
        </p>
      )}

      {loaded && requests.length > 0 && (
        <div className="mt-3">
          <h3 className="text-sm font-medium">Your requests</h3>
          <ul className="mt-1 divide-y divide-[var(--border)] text-sm">
            {requests.map((request) => (
              <li key={request.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                <span className="min-w-0">
                  {request.name}, {request.locationName}
                  {request.adminNote && request.status !== "open" && (
                    <span className="block text-xs text-muted">Admin note: {request.adminNote}</span>
                  )}
                </span>
                <span className="flex items-center gap-2 text-xs text-muted">
                  <span
                    className={`rounded px-2 py-0.5 ${
                      request.status === "open"
                        ? "badge-pending"
                        : request.status === "approved"
                          ? "badge-met"
                          : "border border-[var(--border)]"
                    }`}
                  >
                    {STATUS_LABELS[request.status] ?? request.status}
                  </span>
                  {formatDate(request.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
