"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { BaseOfficePicker } from "@/components/BaseOfficePicker";
import {
  formatLocationPointsLabel,
  type OfficeLocationGroup,
} from "@/lib/planner/office-validation";

type Props = {
  groups: OfficeLocationGroup[];
  currentOfficeId: string | null;
  currentLabel: string | null;
};

/** Settings section where a user views and changes their base office. */
export function BaseOfficeSettings({ groups, currentOfficeId, currentLabel }: Props) {
  const router = useRouter();
  const [value, setValue] = useState(currentOfficeId ?? "");
  const [savedOfficeId, setSavedOfficeId] = useState(currentOfficeId);
  const [savedLabel, setSavedLabel] = useState(currentLabel);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!value) {
      setError("Choose a base office");
      return;
    }
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/settings/base-office", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ officeId: value }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Could not save your base office");
        return;
      }
      setSavedOfficeId(value);
      if (data.current) {
        setSavedLabel(
          `${data.current.officeName}, ${formatLocationPointsLabel(
            data.current.locationName,
            data.current.pointsPerDay,
          )}`,
        );
      }
      setMessage(
        data.changed
          ? "Base office saved. It applies from today, earlier days keep the old one."
          : "That is already your base office.",
      );
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  return (
    <section id="base-office" className="card p-6">
      <h2 className="mb-2 text-lg font-medium">Base office</h2>
      <p className="mb-3 text-sm text-muted">
        {savedLabel ? (
          <>
            Current: <span className="font-medium text-foreground">{savedLabel}</span>
          </>
        ) : (
          "No base office set yet. Days count as 1 point until you pick one."
        )}
      </p>
      <form onSubmit={save} className="space-y-3">
        <BaseOfficePicker groups={groups} value={value} onChange={setValue} label="Change base office" />
        <button
          type="submit"
          disabled={saving || !value || value === savedOfficeId}
          className="btn-primary px-4 py-2 disabled:opacity-50"
        >
          {saving ? "Saving..." : "Save base office"}
        </button>
      </form>
      {error && <p className="mt-3 text-sm text-red-400">{error}</p>}
      {message && <p className="mt-3 text-sm text-green-500">{message}</p>}
    </section>
  );
}
