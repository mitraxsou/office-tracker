"use client";

import { useState } from "react";
import { BaseOfficePicker } from "@/components/BaseOfficePicker";
import { SlotPicker } from "@/components/planner/SlotPicker";
import {
  formatSlotLabel,
  plannerFetch,
  pointsLabel,
} from "@/components/planner/planner-shared";
import { WEEKDAY_CHIPS, weekdayLongName } from "@/lib/planner/calendar-selection";
import type { OfficeLocationGroup } from "@/lib/planner/office-validation";
import { validateTimeRange } from "@/lib/planner/plan-validation";

export type GoToRule = {
  id: string;
  weekday: number;
  officeId: string;
  officeName: string;
  locationName: string;
  pointsPerDay: number;
  slot: string;
  startTime: string | null;
  endTime: string | null;
};

type Props = {
  groups: OfficeLocationGroup[];
  rules: GoToRule[];
  baseOfficeId: string;
  /** Weekdays (1 to 5) offered as a one-click starting point. */
  suggestedWeekdays: number[];
  onChanged: () => void | Promise<void>;
};

/**
 * "My go-to days": weekdays that repeat every month with an office and a time. They show as
 * usual days on the calendar and any single day can be skipped there.
 */
export function GoToDays({ groups, rules, baseOfficeId, suggestedWeekdays, onChanged }: Props) {
  const [editing, setEditing] = useState<number | null>(null);
  const [officeId, setOfficeId] = useState("");
  const [slot, setSlot] = useState("any");
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const rulesFor = (weekday: number) => rules.filter((rule) => rule.weekday === weekday);

  function openEditor(weekday: number) {
    if (editing === weekday) {
      setEditing(null);
      return;
    }
    const existing = rulesFor(weekday)[0];
    setEditing(weekday);
    setOfficeId(existing?.officeId ?? baseOfficeId);
    setSlot(existing?.slot ?? "any");
    setStartTime(existing?.startTime ?? "");
    setEndTime(existing?.endTime ?? "");
    setError(null);
    setMessage(null);
  }

  async function saveRule(event: React.FormEvent) {
    event.preventDefault();
    if (editing === null) return;
    if (!officeId) {
      setError("Choose an office");
      return;
    }
    if (slot === "custom") {
      const range = validateTimeRange("custom", startTime, endTime);
      if (!range.ok) {
        setError(range.error);
        return;
      }
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const existing = rulesFor(editing)[0];
      const result = await plannerFetch("/api/planner/recurring", {
        method: "PUT",
        body: {
          weekday: editing,
          officeId,
          slot,
          startTime: slot === "custom" ? startTime : null,
          endTime: slot === "custom" ? endTime : null,
        },
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      // The rule is keyed by weekday and office, so a new office leaves the old rule behind.
      if (existing && existing.officeId !== officeId) {
        await plannerFetch(`/api/planner/recurring?ruleId=${encodeURIComponent(existing.id)}`, {
          method: "DELETE",
        });
      }
      setMessage(`${weekdayLongName(editing)} saved as a go-to day.`);
      setEditing(null);
      await onChanged();
    } finally {
      setBusy(false);
    }
  }

  async function removeWeekday(weekday: number) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await plannerFetch(`/api/planner/recurring?weekday=${weekday}`, {
        method: "DELETE",
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setMessage(`${weekdayLongName(weekday)} removed from your go-to days.`);
      setEditing(null);
      await onChanged();
    } finally {
      setBusy(false);
    }
  }

  async function applySuggestion() {
    if (!baseOfficeId) {
      setError("Set your base office in Settings first, or pick a weekday below and choose an office.");
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      for (const weekday of suggestedWeekdays) {
        const result = await plannerFetch("/api/planner/recurring", {
          method: "PUT",
          body: { weekday, officeId: baseOfficeId, slot: "any" },
        });
        if (!result.ok) {
          setError(result.error);
          return;
        }
      }
      setMessage("Go-to days saved. Change the office or time on any day below.");
      await onChanged();
    } finally {
      setBusy(false);
    }
  }

  const suggestionNames = suggestedWeekdays.map((weekday) => weekdayLongName(weekday));

  return (
    <section aria-labelledby="goto-heading" className="card p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="goto-heading" className="text-lg font-medium">
          My go-to days
        </h2>
        <p className="text-xs text-muted">These repeat every month and show as usual days on the calendar.</p>
      </div>

      <div className="mt-3 grid grid-cols-5 gap-1.5 sm:gap-2">
        {WEEKDAY_CHIPS.map((chip) => {
          const dayRules = rulesFor(chip.weekday);
          const active = dayRules.length > 0;
          const open = editing === chip.weekday;
          return (
            <button
              key={chip.weekday}
              type="button"
              aria-pressed={open}
              aria-label={
                active
                  ? `${weekdayLongName(chip.weekday)}, go-to day at ${dayRules
                      .map((rule) => rule.officeName)
                      .join(" and ")}. Edit.`
                  : `${weekdayLongName(chip.weekday)}, not a go-to day. Set up.`
              }
              onClick={() => openEditor(chip.weekday)}
              disabled={busy}
              className={`flex min-h-16 min-w-0 flex-col items-center justify-center rounded-lg border px-1 py-2 text-center text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--pwc-orange)] ${
                open
                  ? "border-[var(--pwc-orange)] ring-2 ring-[var(--pwc-orange)]"
                  : active
                    ? "border-dashed border-[var(--pwc-orange)]/50 bg-[var(--pwc-orange)]/10"
                    : "border-[var(--border)] text-muted hover:border-[var(--pwc-orange)]"
              }`}
            >
              <span className="font-medium">{chip.label}</span>
              {active ? (
                <span className="mt-0.5 w-full truncate text-[10px] text-muted sm:text-xs">
                  {dayRules[0]!.officeName}
                </span>
              ) : (
                <span className="mt-0.5 text-[10px] text-muted sm:text-xs">Not set</span>
              )}
              {active && (
                <span className="w-full truncate text-[10px] text-muted sm:text-xs">
                  {formatSlotLabel(dayRules[0]!.slot, dayRules[0]!.startTime, dayRules[0]!.endTime)}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {rules.length === 0 && suggestedWeekdays.length > 0 && (
        <div className="mt-3">
          <button
            type="button"
            onClick={() => void applySuggestion()}
            disabled={busy}
            className="btn-secondary px-3 py-1.5 text-sm disabled:opacity-50"
          >
            Use {suggestionNames.join(" and ")} as go-to days
          </button>
          <p className="mt-1 text-xs text-muted">
            Based on the usual office days in your notification settings. Uses your base office and any time.
          </p>
        </div>
      )}

      {editing !== null && (
        <form onSubmit={saveRule} className="mt-4 space-y-3 rounded-lg border border-[var(--border)] p-3">
          <h3 className="text-sm font-medium">{weekdayLongName(editing)}</h3>
          <BaseOfficePicker
            groups={groups}
            value={officeId}
            onChange={setOfficeId}
            id="goto-office"
            label="Office"
            showHelp={false}
            allowRequest={false}
            disabled={busy}
          />
          <SlotPicker
            idBase="goto"
            slot={slot}
            startTime={startTime}
            endTime={endTime}
            disabled={busy}
            onChange={(patch) => {
              if (patch.slot !== undefined) setSlot(patch.slot);
              if (patch.startTime !== undefined) setStartTime(patch.startTime);
              if (patch.endTime !== undefined) setEndTime(patch.endTime);
            }}
          />
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy} className="btn-primary px-4 py-2 text-sm disabled:opacity-50">
              {busy ? "Saving..." : "Save go-to day"}
            </button>
            {rulesFor(editing).length > 0 && (
              <button
                type="button"
                onClick={() => void removeWeekday(editing)}
                disabled={busy}
                className="btn-secondary px-4 py-2 text-sm disabled:opacity-50"
              >
                Remove go-to day
              </button>
            )}
            <button
              type="button"
              onClick={() => setEditing(null)}
              disabled={busy}
              className="btn-secondary px-4 py-2 text-sm disabled:opacity-50"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {rules.length > 0 && (
        <ul className="mt-3 space-y-1 text-xs text-muted">
          {rules.map((rule) => (
            <li key={rule.id}>
              {weekdayLongName(rule.weekday)}: {rule.officeName}, {rule.locationName} (
              {pointsLabel(rule.pointsPerDay)} per day),{" "}
              {formatSlotLabel(rule.slot, rule.startTime, rule.endTime)}
            </li>
          ))}
        </ul>
      )}

      {error && (
        <p role="alert" className="mt-3 text-sm text-red-400">
          {error}
        </p>
      )}
      {message && !error && (
        <p role="status" className="mt-3 text-sm text-green-500">
          {message}
        </p>
      )}
    </section>
  );
}
