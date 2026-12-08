"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { BaseOfficePicker } from "@/components/BaseOfficePicker";
import { plannerFetch, pointsLabel } from "@/components/planner/planner-shared";
import {
  selectableLocationGroups,
  type OfficeLocationGroup,
} from "@/lib/planner/office-validation";

type TodayTag = {
  officeId: string;
  officeName: string;
  locationName: string;
  pointsPerDay: number;
};

type Props = {
  /** For example "Pune Baner". Shown while no office is set for today. */
  baseOfficeName?: string | null;
};

/**
 * Lets a user who is in the office today set which office it is, when it is not their base
 * office. The parent renders it only when the user has presence today.
 */
export function TodayOfficeControl({ baseOfficeName = null }: Props) {
  const router = useRouter();
  const [groups, setGroups] = useState<OfficeLocationGroup[]>([]);
  const [tag, setTag] = useState<TodayTag | null>(null);
  const [value, setValue] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      const [officesRes, tagRes] = await Promise.all([
        plannerFetch<{ locations: OfficeLocationGroup[] }>("/api/planner/offices"),
        plannerFetch<{ tag: TodayTag | null }>("/api/planner/today-office"),
      ]);
      if (cancelled) return;
      if (officesRes.ok) setGroups(officesRes.data.locations);
      if (tagRes.ok) {
        setTag(tagRes.data.tag);
        setValue(tagRes.data.tag?.officeId ?? "");
      }
      setLoaded(true);
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  if (!loaded || selectableLocationGroups(groups).length === 0) return null;

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!value) {
      setError("Choose an office");
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await plannerFetch("/api/planner/today-office", {
        method: "PUT",
        body: { officeId: value },
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      const refreshed = await plannerFetch<{ tag: TodayTag | null }>("/api/planner/today-office");
      if (refreshed.ok) setTag(refreshed.data.tag);
      setMessage("Today's office saved.");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function clear() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await plannerFetch("/api/planner/today-office", { method: "DELETE" });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setTag(null);
      setValue("");
      setMessage("Today uses your base office again.");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="today-office-heading" className="card p-4">
      <h2 id="today-office-heading" className="text-sm font-medium">
        Today&apos;s office
      </h2>
      <p className="mt-1 text-xs text-muted">
        {tag
          ? `Set to ${tag.officeName} (${pointsLabel(tag.pointsPerDay)} per day).`
          : baseOfficeName
            ? `Using your base office, ${baseOfficeName}. Change it if you are somewhere else today.`
            : "Using your base office. Change it if you are somewhere else today."}
      </p>
      <form onSubmit={save} className="mt-3 space-y-3">
        <BaseOfficePicker
          groups={groups}
          value={value}
          onChange={setValue}
          id="today-office"
          label="Office today"
          showHelp={false}
          allowRequest={false}
          disabled={busy}
        />
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            disabled={busy || !value || value === tag?.officeId}
            className="btn-primary px-3 py-1.5 text-sm disabled:opacity-50"
          >
            {busy ? "Saving..." : "Save today's office"}
          </button>
          {tag && (
            <button
              type="button"
              onClick={() => void clear()}
              disabled={busy}
              className="btn-secondary px-3 py-1.5 text-sm disabled:opacity-50"
            >
              Use base office
            </button>
          )}
        </div>
      </form>
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-400">
          {error}
        </p>
      )}
      {message && !error && (
        <p role="status" className="mt-2 text-sm text-green-500">
          {message}
        </p>
      )}
    </section>
  );
}
