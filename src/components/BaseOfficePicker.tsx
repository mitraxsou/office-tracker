"use client";

import { useState } from "react";
import {
  formatLocationPointsLabel,
  selectableLocationGroups,
  type OfficeLocationGroup,
} from "@/lib/planner/office-validation";

export const BASE_OFFICE_HELP =
  "Wi-Fi cannot tell which office you are in, so this is used for your points and plans.";

type Props = {
  groups: OfficeLocationGroup[];
  value: string;
  onChange: (officeId: string) => void;
  id?: string;
  label?: string;
  required?: boolean;
  disabled?: boolean;
  /** Show the Wi-Fi help line under the selector. */
  showHelp?: boolean;
  /** Show the "Request a new office" link and inline form. Users only, not admins. */
  allowRequest?: boolean;
};

export function BaseOfficePicker({
  groups,
  value,
  onChange,
  id = "base-office",
  label = "Base office",
  required = false,
  disabled = false,
  showHelp = true,
  allowRequest = true,
}: Props) {
  const selectable = selectableLocationGroups(groups);
  const [requestOpen, setRequestOpen] = useState(false);
  const [requestName, setRequestName] = useState("");
  const [requestCity, setRequestCity] = useState("");
  const [requestBusy, setRequestBusy] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [requestSent, setRequestSent] = useState(false);

  async function submitRequest() {
    setRequestBusy(true);
    setRequestError(null);
    try {
      const res = await fetch("/api/settings/office-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: requestName, locationName: requestCity }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setRequestError(data.error ?? "Could not send the request");
        return;
      }
      setRequestSent(true);
      setRequestName("");
      setRequestCity("");
      setRequestOpen(false);
    } finally {
      setRequestBusy(false);
    }
  }

  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm text-muted">
        {label}
        {required ? " (required)" : ""}
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required={required}
        disabled={disabled}
        className="w-full max-w-md rounded-lg border px-3 py-2 disabled:opacity-50"
      >
        <option value="">Choose an office</option>
        {selectable.map((group) => (
          <optgroup key={group.id} label={formatLocationPointsLabel(group.name, group.pointsPerDay)}>
            {group.offices.map((office) => (
              <option key={office.id} value={office.id}>
                {office.name}
                {office.pointsPerDay !== undefined && office.pointsPerDay !== group.pointsPerDay
                  ? ` (${office.pointsPerDay} ${office.pointsPerDay === 1 ? "point" : "points"} per day)`
                  : ""}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      {showHelp && <p className="mt-1 text-xs text-muted">{BASE_OFFICE_HELP}</p>}

      {allowRequest && (
        <div className="mt-2">
          {requestSent && !requestOpen && (
            <p className="text-xs text-green-500">
              Request sent. An admin will add the office, then you can pick it here.
            </p>
          )}
          {!requestOpen && (
            <button
              type="button"
              onClick={() => {
                setRequestOpen(true);
                setRequestSent(false);
              }}
              className="text-xs text-accent hover:underline"
            >
              Request a new office
            </button>
          )}
          {requestOpen && (
            <div className="mt-2 max-w-md space-y-2 rounded-lg border border-[var(--border)] p-3">
              <label className="block text-xs text-muted">
                Office name
                <input
                  type="text"
                  value={requestName}
                  onChange={(e) => setRequestName(e.target.value)}
                  maxLength={120}
                  placeholder="For example Pune Baner"
                  className="mt-1 w-full rounded-lg border px-3 py-2 text-sm"
                />
              </label>
              <label className="block text-xs text-muted">
                City
                <input
                  type="text"
                  value={requestCity}
                  onChange={(e) => setRequestCity(e.target.value)}
                  maxLength={80}
                  placeholder="For example Pune"
                  className="mt-1 w-full rounded-lg border px-3 py-2 text-sm"
                />
              </label>
              {requestError && <p className="text-xs text-red-400">{requestError}</p>}
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={requestBusy || !requestName.trim() || !requestCity.trim()}
                  onClick={() => void submitRequest()}
                  className="btn-primary px-3 py-1.5 text-sm disabled:opacity-50"
                >
                  {requestBusy ? "Sending..." : "Send request"}
                </button>
                <button
                  type="button"
                  onClick={() => setRequestOpen(false)}
                  className="btn-secondary px-3 py-1.5 text-sm"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
