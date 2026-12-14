"use client";

import { useState } from "react";
import { BaseOfficePicker } from "@/components/BaseOfficePicker";
import { SlotPicker } from "@/components/planner/SlotPicker";
import { formatDayKeyShort, selectionSummary } from "@/lib/planner/calendar-selection";
import type { OfficeLocationGroup } from "@/lib/planner/office-validation";
import { MAX_PLAN_NOTE_LENGTH, validateTimeRange } from "@/lib/planner/plan-validation";

export type FormEntry = {
  officeId: string;
  slot: string;
  startTime: string;
  endTime: string;
  note: string;
};

export function emptyFormEntry(officeId: string): FormEntry {
  return { officeId, slot: "any", startTime: "", endTime: "", note: "" };
}

export type DayStatus = "none" | "explicit" | "recurring" | "skipped";

type Props = {
  selectedDays: string[];
  groups: OfficeLocationGroup[];
  initialEntries: FormEntry[];
  /** Plan status when exactly one day is selected. */
  dayStatus: DayStatus;
  busy: boolean;
  message: string | null;
  error: string | null;
  onSave: (entries: FormEntry[]) => void;
  onClear: () => void;
  onSkip: () => void;
  onClose: () => void;
  /** Office used for the second entry when the user adds one. */
  defaultOfficeId: string;
};

function validateEntries(entries: FormEntry[]): string | null {
  if (entries.length === 0) return "Choose an office";
  const seen = new Set<string>();
  for (const entry of entries) {
    if (!entry.officeId) return "Choose an office";
    if (seen.has(entry.officeId)) return "Each office can appear once per day";
    seen.add(entry.officeId);
    if (entry.slot === "custom") {
      const range = validateTimeRange("custom", entry.startTime, entry.endTime);
      if (!range.ok) return range.error;
    }
  }
  return null;
}

const STATUS_TEXT: Record<DayStatus, string | null> = {
  none: null,
  explicit: "You planned this day.",
  recurring: "Usual day from your go-to days. Save to plan it differently, or skip it.",
  skipped: "You skipped this day. Clear day to bring back your usual plan.",
};

/**
 * Side panel on desktop, bottom sheet on mobile (the parent controls the placement classes).
 * Holds the office, time and note for the selected days. The parent remounts it with a new
 * key when the selection or the saved data changes, so the form always starts from the plan.
 */
export function PlanDayPanel({
  selectedDays,
  groups,
  initialEntries,
  dayStatus,
  busy,
  message,
  error,
  onSave,
  onClear,
  onSkip,
  onClose,
  defaultOfficeId,
}: Props) {
  const [entries, setEntries] = useState<FormEntry[]>(
    initialEntries.length > 0 ? initialEntries : [emptyFormEntry(defaultOfficeId)],
  );
  const [localError, setLocalError] = useState<string | null>(null);

  const multi = selectedDays.length > 1;
  const daysLabel = multi
    ? selectionSummary(selectedDays.length)
    : selectedDays[0]
      ? formatDayKeyShort(selectedDays[0])
      : "No day selected";

  function updateEntry(index: number, patch: Partial<FormEntry>) {
    setEntries((current) => current.map((entry, i) => (i === index ? { ...entry, ...patch } : entry)));
  }

  function handleSave(event: React.FormEvent) {
    event.preventDefault();
    const problem = validateEntries(multi ? entries.slice(0, 1) : entries);
    if (problem) {
      setLocalError(problem);
      return;
    }
    setLocalError(null);
    onSave(multi ? entries.slice(0, 1) : entries);
  }

  const statusText = !multi ? STATUS_TEXT[dayStatus] : null;
  const shownError = localError ?? error;

  return (
    <form
      onSubmit={handleSave}
      aria-label="Plan for the selected days"
      className="space-y-4 p-4"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-medium">{daysLabel}</h2>
          {multi && (
            <p className="mt-0.5 text-xs text-muted">
              The same office and time apply to every selected day.
            </p>
          )}
          {statusText && <p className="mt-0.5 text-xs text-muted">{statusText}</p>}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="btn-secondary px-2.5 py-1 text-xs md:hidden"
          aria-label="Close the day panel"
        >
          Close panel
        </button>
      </div>

      {(multi ? entries.slice(0, 1) : entries).map((entry, index) => {
        const idBase = `plan-entry-${index}`;
        return (
          <fieldset key={index} className="space-y-3 rounded-lg border border-[var(--border)] p-3">
            <legend className="px-1 text-xs text-muted">
              {index === 0 ? "Office and time" : "Second office"}
            </legend>
            <BaseOfficePicker
              groups={groups}
              value={entry.officeId}
              onChange={(officeId) => updateEntry(index, { officeId })}
              id={`${idBase}-office`}
              label="Office"
              showHelp={false}
              allowRequest={false}
              disabled={busy}
            />

            <SlotPicker
              idBase={idBase}
              slot={entry.slot}
              startTime={entry.startTime}
              endTime={entry.endTime}
              disabled={busy}
              onChange={(patch) => updateEntry(index, patch)}
            />

            <label className="block text-xs text-muted" htmlFor={`${idBase}-note`}>
              Note (optional)
              <input
                id={`${idBase}-note`}
                type="text"
                value={entry.note}
                maxLength={MAX_PLAN_NOTE_LENGTH}
                onChange={(e) => updateEntry(index, { note: e.target.value })}
                disabled={busy}
                placeholder="For example Team lunch"
                className="mt-1 w-full rounded-lg border px-3 py-2 text-sm"
              />
            </label>

            {index > 0 && (
              <button
                type="button"
                onClick={() => setEntries((current) => current.filter((_, i) => i !== index))}
                className="text-xs text-accent hover:underline"
              >
                Remove second office
              </button>
            )}
          </fieldset>
        );
      })}

      {!multi && entries.length < 2 && (
        <button
          type="button"
          onClick={() => setEntries((current) => [...current, emptyFormEntry(defaultOfficeId)])}
          disabled={busy}
          className="text-sm text-accent hover:underline disabled:opacity-50"
        >
          Add a second office
        </button>
      )}
      {multi && (
        <p className="text-xs text-muted">
          To plan two offices on one day, select that day alone. Existing plans for other offices on the
          selected days are kept.
        </p>
      )}

      {shownError && (
        <p role="alert" className="text-sm text-red-400">
          {shownError}
        </p>
      )}
      {message && !shownError && (
        <p role="status" className="text-sm text-green-500">
          {message}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className="btn-primary px-4 py-2 text-sm disabled:opacity-50">
          {busy ? "Saving..." : multi ? "Save days" : "Save day"}
        </button>
        <button
          type="button"
          onClick={onClear}
          disabled={busy}
          className="btn-secondary px-4 py-2 text-sm disabled:opacity-50"
        >
          {multi ? "Clear days" : "Clear day"}
        </button>
        {!multi && dayStatus === "recurring" && (
          <button
            type="button"
            onClick={onSkip}
            disabled={busy}
            className="btn-secondary px-4 py-2 text-sm disabled:opacity-50"
          >
            Skip this day
          </button>
        )}
      </div>
    </form>
  );
}
