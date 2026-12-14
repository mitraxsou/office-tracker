"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { GoToDays, type GoToRule } from "@/components/planner/GoToDays";
import { OfficeRequestForm } from "@/components/planner/OfficeRequestForm";
import { PlanCalendar, type CalendarDayInfo } from "@/components/planner/PlanCalendar";
import {
  PlanDayPanel,
  type DayStatus,
  type FormEntry,
} from "@/components/planner/PlanDayPanel";
import {
  buildOfficeLookup,
  plannerFetch,
  pointsLabel,
} from "@/components/planner/planner-shared";
import { formatMonthLabel } from "@/lib/month-range";
import {
  EMPTY_SELECTION,
  WEEKDAY_CHIPS,
  allWeekdayDayKeys,
  editableMonthTabs,
  formatDayKeyShort,
  isGroupSelected,
  monthOfDay,
  toggleDayGroup,
  weekdayChipDayKeys,
  type SelectionState,
} from "@/lib/planner/calendar-selection";
import type { OfficeLocationGroup } from "@/lib/planner/office-validation";
import {
  resolveDayPlan,
  type ExplicitPlanRow,
  type RecurringRuleRow,
} from "@/lib/planner/resolve-plan";

type PlanEntry = ExplicitPlanRow & {
  id: string;
  officeName: string;
  locationName: string;
  pointsPerDay: number;
};

export type MyPlanOffice = {
  officeId: string;
  officeName: string;
  locationName: string;
  pointsPerDay: number;
};

type Props = {
  groups: OfficeLocationGroup[];
  timezone: string;
  todayKey: string;
  /** Months that are scored in points. Cells show the points value only in these months. */
  pointsMonthKeys: string[];
  baseOffice: MyPlanOffice | null;
  todayOffice: MyPlanOffice | null;
  /** Weekdays (1 to 5) offered as a one-click starting set of go-to days. */
  suggestedWeekdays: number[];
};

function toPayload(entry: FormEntry) {
  const custom = entry.slot === "custom";
  return {
    officeId: entry.officeId,
    slot: entry.slot,
    startTime: custom ? entry.startTime : null,
    endTime: custom ? entry.endTime : null,
    note: entry.note.trim() === "" ? null : entry.note.trim(),
  };
}

export function MyPlanTab({
  groups,
  timezone,
  todayKey,
  pointsMonthKeys,
  baseOffice,
  todayOffice,
  suggestedWeekdays,
}: Props) {
  const monthTabs = useMemo(() => editableMonthTabs(todayKey), [todayKey]);
  const lookup = useMemo(() => buildOfficeLookup(groups), [groups]);

  const [month, setMonth] = useState(monthTabs[0].monthKey);
  const [entriesByMonth, setEntriesByMonth] = useState<Record<string, PlanEntry[]>>({});
  const [rules, setRules] = useState<GoToRule[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selection, setSelection] = useState<SelectionState>(EMPTY_SELECTION);
  const [multiMode, setMultiMode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  const loadMonth = useCallback(async (monthKey: string) => {
    const result = await plannerFetch<{ entries: PlanEntry[] }>(
      `/api/planner/plans?month=${encodeURIComponent(monthKey)}`,
    );
    if (!result.ok) {
      setLoadError(result.error);
      return;
    }
    setEntriesByMonth((current) => ({ ...current, [monthKey]: result.data.entries }));
  }, []);

  const loadRules = useCallback(async () => {
    const result = await plannerFetch<{ rules: GoToRule[] }>("/api/planner/recurring");
    if (!result.ok) {
      setLoadError(result.error);
      return;
    }
    setRules(result.data.rules);
  }, []);

  useEffect(() => {
    void loadMonth(monthTabs[0].monthKey);
    void loadMonth(monthTabs[1].monthKey);
    void loadRules();
  }, [loadMonth, loadRules, monthTabs]);

  const allEntries = useMemo(
    () => Object.values(entriesByMonth).flat(),
    [entriesByMonth],
  );

  const recurringRows: RecurringRuleRow[] = useMemo(
    () =>
      rules.map((rule) => ({
        weekday: rule.weekday,
        officeId: rule.officeId,
        slot: rule.slot,
        startTime: rule.startTime,
        endTime: rule.endTime,
      })),
    [rules],
  );

  // Office name and points for ids that may no longer be in the active picker list.
  const officeMeta = useMemo(() => {
    const meta = new Map<string, { name: string; points: number }>();
    for (const office of Object.values(lookup)) {
      meta.set(office.id, { name: office.name, points: office.pointsPerDay });
    }
    for (const entry of allEntries) {
      if (!meta.has(entry.officeId)) {
        meta.set(entry.officeId, { name: entry.officeName, points: entry.pointsPerDay });
      }
    }
    for (const rule of rules) {
      if (!meta.has(rule.officeId)) {
        meta.set(rule.officeId, { name: rule.officeName, points: rule.pointsPerDay });
      }
    }
    return meta;
  }, [lookup, allEntries, rules]);

  const resolve = useCallback(
    (dayKey: string) => resolveDayPlan(dayKey, allEntries, recurringRows),
    [allEntries, recurringRows],
  );

  const getDayInfo = useCallback(
    (dayKey: string): CalendarDayInfo => {
      const plan = resolve(dayKey);
      const names = plan.entries.map((entry) => officeMeta.get(entry.officeId)?.name ?? "Office");
      const points = plan.entries.length
        ? Math.max(...plan.entries.map((entry) => officeMeta.get(entry.officeId)?.points ?? 1))
        : null;
      return { source: plan.source, officeNames: names, points };
    },
    [resolve, officeMeta],
  );

  const showPoints = pointsMonthKeys.includes(month);
  const defaultOfficeId =
    baseOffice && lookup[baseOffice.officeId] ? baseOffice.officeId : "";

  // The form starts from the saved plan when exactly one day is selected.
  const singleDay = selection.selected.length === 1 ? selection.selected[0]! : null;
  const initialEntries: FormEntry[] = useMemo(() => {
    if (!singleDay) return [];
    const plan = resolve(singleDay);
    return plan.entries.map((entry) => ({
      officeId: entry.officeId,
      slot: entry.slot,
      startTime: entry.slot === "custom" ? (entry.startTime ?? "") : "",
      endTime: entry.slot === "custom" ? (entry.endTime ?? "") : "",
      note: entry.note ?? "",
    }));
  }, [singleDay, resolve]);
  const dayStatus: DayStatus = singleDay ? resolve(singleDay).source : "none";

  const selectionKey = selection.selected.join(",");

  function changeMonth(next: string) {
    setMonth(next);
    setSelection(EMPTY_SELECTION);
    setMessage(null);
    setError(null);
  }

  async function refreshAfterWrite(dayKeys: readonly string[]) {
    const months = Array.from(new Set(dayKeys.map(monthOfDay)));
    await Promise.all(months.map((monthKey) => loadMonth(monthKey)));
    setVersion((value) => value + 1);
  }

  async function runWrite(
    action: () => ReturnType<typeof plannerFetch>,
    successMessage: string,
    dayKeys: readonly string[],
  ) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await action();
      if (!result.ok) {
        setError(result.error);
        return;
      }
      await refreshAfterWrite(dayKeys);
      setMessage(successMessage);
    } finally {
      setBusy(false);
    }
  }

  function handleSave(entries: FormEntry[]) {
    const days = selection.selected;
    if (days.length === 1) {
      void runWrite(
        () =>
          plannerFetch("/api/planner/plans", {
            method: "PUT",
            body: { dayKey: days[0], entries: entries.map(toPayload) },
          }),
        `Saved ${formatDayKeyShort(days[0]!)}.`,
        days,
      );
      return;
    }
    void runWrite(
      () =>
        plannerFetch("/api/planner/plans/bulk", {
          method: "POST",
          body: { action: "apply", dayKeys: days, entry: toPayload(entries[0]!) },
        }),
      `Saved ${days.length} days.`,
      days,
    );
  }

  function handleClear() {
    const days = selection.selected;
    if (days.length === 1) {
      void runWrite(
        () =>
          plannerFetch(`/api/planner/plans?dayKey=${encodeURIComponent(days[0]!)}`, {
            method: "DELETE",
          }),
        `Cleared ${formatDayKeyShort(days[0]!)}.`,
        days,
      );
      return;
    }
    void runWrite(
      () =>
        plannerFetch("/api/planner/plans/bulk", {
          method: "POST",
          body: { action: "clear", dayKeys: days },
        }),
      `Cleared ${days.length} days.`,
      days,
    );
  }

  function handleSkip() {
    const day = selection.selected[0];
    if (!day) return;
    void runWrite(
      () => plannerFetch("/api/planner/plans/skip", { method: "POST", body: { dayKey: day } }),
      `Skipped ${formatDayKeyShort(day)}.`,
      [day],
    );
  }

  const baseLabel = baseOffice
    ? `${baseOffice.officeName} (${pointsLabel(baseOffice.pointsPerDay)} per day)`
    : null;
  const todayLabel = todayOffice
    ? `${todayOffice.officeName} (${pointsLabel(todayOffice.pointsPerDay)} per day)`
    : null;

  return (
    <div className="space-y-4">
      {loadError && (
        <p role="alert" className="rounded-lg border border-[var(--pwc-orange)]/40 bg-[var(--pwc-orange-muted)] px-4 py-3 text-sm">
          {loadError}
        </p>
      )}

      <section aria-labelledby="calendar-heading" className="card p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="calendar-heading" className="text-lg font-medium">
            {formatMonthLabel(month, timezone)}
          </h2>
          <div role="group" aria-label="Choose month" className="flex gap-1.5">
            {monthTabs.map((tab) => (
              <button
                key={tab.monthKey}
                type="button"
                aria-pressed={month === tab.monthKey}
                onClick={() => changeMonth(tab.monthKey)}
                className={`rounded-lg border px-3 py-1.5 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--pwc-orange)] ${
                  month === tab.monthKey
                    ? "border-[var(--pwc-orange)] bg-[var(--pwc-orange-muted)] text-accent"
                    : "border-[var(--border)] text-muted hover:border-[var(--pwc-orange)]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs text-muted">Quick select</span>
          {WEEKDAY_CHIPS.map((chip) => {
            const keys = weekdayChipDayKeys(month, chip.weekday, todayKey);
            return (
              <button
                key={chip.weekday}
                type="button"
                disabled={keys.length === 0}
                aria-pressed={isGroupSelected(selection.selected, keys)}
                aria-label={`Select every ${chip.label} in this month`}
                onClick={() => setSelection((current) => toggleDayGroup(current, keys))}
                className={`rounded-full border px-3 py-1 text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--pwc-orange)] disabled:opacity-40 ${
                  isGroupSelected(selection.selected, keys)
                    ? "border-[var(--pwc-orange)] bg-[var(--pwc-orange-muted)] text-accent"
                    : "border-[var(--border)] text-muted hover:border-[var(--pwc-orange)]"
                }`}
              >
                {chip.label}
              </button>
            );
          })}
          {(() => {
            const keys = allWeekdayDayKeys(month, todayKey);
            const active = isGroupSelected(selection.selected, keys);
            return (
              <button
                type="button"
                disabled={keys.length === 0}
                aria-pressed={active}
                onClick={() => setSelection((current) => toggleDayGroup(current, keys))}
                className={`rounded-full border px-3 py-1 text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--pwc-orange)] disabled:opacity-40 ${
                  active
                    ? "border-[var(--pwc-orange)] bg-[var(--pwc-orange-muted)] text-accent"
                    : "border-[var(--border)] text-muted hover:border-[var(--pwc-orange)]"
                }`}
              >
                All weekdays
              </button>
            );
          })()}
          {selection.selected.length > 0 && (
            <button
              type="button"
              onClick={() => setSelection(EMPTY_SELECTION)}
              className="ml-1 text-xs text-accent hover:underline"
            >
              Clear selection
            </button>
          )}
        </div>

        <label className="mt-2 flex items-center gap-2 text-xs text-muted">
          <input
            type="checkbox"
            checked={multiMode}
            onChange={(e) => setMultiMode(e.target.checked)}
            className="h-4 w-4"
          />
          Select several days by tapping
        </label>
        <p className="mt-1 text-xs text-muted">
          Click a day, shift-click for a range, or drag across days. Past days are read-only.
        </p>

        <div className="mt-4 grid gap-4 md:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="min-w-0">
            <PlanCalendar
              monthKey={month}
              todayKey={todayKey}
              selection={selection}
              onSelectionChange={(next) => {
                setSelection(next);
                setMessage(null);
                setError(null);
              }}
              multiMode={multiMode}
              showPoints={showPoints}
              getDayInfo={getDayInfo}
            />

            <ul aria-label="Calendar legend" className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
              <li className="flex items-center gap-1.5">
                <span aria-hidden="true" className="inline-block h-3 w-3 rounded border border-[var(--pwc-orange)]/60 bg-[var(--pwc-orange)]/20" />
                Planned
              </li>
              <li className="flex items-center gap-1.5">
                <span aria-hidden="true" className="inline-block h-3 w-3 rounded border border-dashed border-[var(--pwc-orange)]/50 bg-[var(--pwc-orange)]/5" />
                Usual day
              </li>
              <li className="flex items-center gap-1.5">
                <span aria-hidden="true" className="inline-block h-3 w-3 rounded border border-dashed border-[var(--border)]" />
                Skipped
              </li>
              <li className="flex items-center gap-1.5">
                <span aria-hidden="true" className="inline-block h-3 w-3 rounded ring-2 ring-[var(--pwc-orange)]" />
                Selected
              </li>
            </ul>
            <dl className="mt-2 space-y-0.5 text-xs text-muted">
              <div className="flex flex-wrap gap-1">
                <dt>Base office:</dt>
                <dd className="text-foreground">{baseLabel ?? "Not set. Choose one in Settings."}</dd>
              </div>
              <div className="flex flex-wrap gap-1">
                <dt>Today&apos;s office:</dt>
                <dd className="text-foreground">
                  {todayLabel ?? (baseLabel ? "Same as base office" : "Not set")}
                </dd>
              </div>
            </dl>
            {!showPoints && (
              <p className="mt-2 text-xs text-muted">
                This month is scored in office days, so points are not shown on the calendar.
              </p>
            )}
          </div>

          <aside
            aria-label="Day plan"
            className={`${
              selection.selected.length > 0
                ? "fixed inset-x-0 bottom-0 z-40 max-h-[75vh] overflow-y-auto rounded-t-2xl border-t border-[var(--border)] bg-[var(--background-elevated)] shadow-2xl"
                : "hidden"
            } md:sticky md:top-24 md:z-auto md:block md:max-h-none md:self-start md:overflow-visible md:rounded-lg md:border md:border-[var(--border)] md:shadow-none`}
          >
            {selection.selected.length > 0 ? (
              <PlanDayPanel
                key={`${selectionKey}:${version}`}
                selectedDays={selection.selected}
                groups={groups}
                initialEntries={initialEntries}
                dayStatus={dayStatus}
                busy={busy}
                message={message}
                error={error}
                defaultOfficeId={defaultOfficeId}
                onSave={handleSave}
                onClear={handleClear}
                onSkip={handleSkip}
                onClose={() => setSelection(EMPTY_SELECTION)}
              />
            ) : (
              <div className="p-4 text-sm text-muted">
                <p>Select a day to set your office and time.</p>
                {message && (
                  <p role="status" className="mt-2 text-green-500">
                    {message}
                  </p>
                )}
                {!defaultOfficeId && groups.length > 0 && (
                  <p className="mt-2 text-xs">
                    Tip: set a base office in Settings and it is filled in for you.
                  </p>
                )}
              </div>
            )}
          </aside>
        </div>
        {selection.selected.length > 0 && <div aria-hidden="true" className="h-80 md:hidden" />}
      </section>

      <GoToDays
        groups={groups}
        rules={rules}
        baseOfficeId={defaultOfficeId}
        suggestedWeekdays={suggestedWeekdays}
        onChanged={async () => {
          await loadRules();
          setVersion((value) => value + 1);
        }}
      />

      <OfficeRequestForm />
    </div>
  );
}