"use client";

import { useMemo } from "react";
import { calendarWeeksForMonth } from "@/lib/month-range";
import { dayCountsAsVisited, type MonthlyProgressDay } from "@/lib/monthly-progress";
import { parseMonthKey } from "@/lib/month-range";

const WEEKDAY_LABELS = ["M", "T", "W", "T", "F", "S", "S"];

type DeskClockCalendarProps = {
  monthKey: string;
  todayKey: string;
  monthDays: MonthlyProgressDay[];
  /** Past day currently open in the Today panel (null = live today). */
  selectedDayKey?: string | null;
  /** Called with a day key to open it, or null to return to today. */
  onSelectDay?: (dayKey: string | null) => void;
  /** Daily hours target, used only for the tooltip. */
  hoursTarget?: number;
};

function dayLabel(dayKey: string): string {
  const [y, m, d] = dayKey.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

export function DeskClockCalendar({
  monthKey,
  todayKey,
  monthDays,
  selectedDayKey = null,
  onSelectDay,
  hoursTarget,
}: DeskClockCalendarProps) {
  const weeks = useMemo(() => calendarWeeksForMonth(monthKey, 1), [monthKey]);
  const dayMap = useMemo(
    () => new Map(monthDays.map((d) => [d.dayKey, d])),
    [monthDays],
  );
  const { year, month } = parseMonthKey(monthKey);
  const monthTitle = new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric",
  }).format(new Date(year, month - 1, 1));
  const interactive = typeof onSelectDay === "function";

  return (
    <div className="w-full max-w-[220px] shrink-0">
      <p className="mb-1.5 text-center text-[10px] font-medium uppercase tracking-wide text-muted">
        {monthTitle}
      </p>
      <table className="w-full border-collapse text-[10px]">
        <thead>
          <tr>
            {WEEKDAY_LABELS.map((label, i) => (
              <th key={i} className="pb-0.5 text-center font-medium text-muted">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week, wi) => (
            <tr key={wi}>
              {week.map((cell, ci) => {
                if (!cell.dayKey || cell.dayOfMonth === null) {
                  return <td key={ci} className="h-7 p-0" />;
                }
                const dayKey = cell.dayKey;
                const summary = dayMap.get(dayKey);
                const isToday = dayKey === todayKey;
                const isFuture = dayKey > todayKey;
                const isSelected = dayKey === selectedDayKey;
                // Any office time counts as a visit. Hitting the hours target is separate.
                const visited = dayCountsAsVisited(summary?.hours ?? 0);
                const met = summary?.metTarget ?? false;

                const circleClass = [
                  "relative mx-auto flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-medium transition-colors",
                  visited
                    ? "border border-green-400/70 bg-green-500/20 text-green-400"
                    : "border border-transparent",
                  isToday ? "ring-2 ring-[var(--pwc-orange)]" : "",
                  isSelected
                    ? "ring-2 ring-[var(--pwc-orange)] ring-offset-2 ring-offset-[var(--background-elevated)]"
                    : "",
                  isFuture ? "opacity-40" : "",
                  interactive && !isFuture && !isSelected && !isToday
                    ? "group-hover:border-[var(--pwc-orange)]/60"
                    : "",
                ]
                  .filter(Boolean)
                  .join(" ");

                const title = `${dayLabel(dayKey)}${
                  visited
                    ? `: office visit${
                        hoursTarget !== undefined
                          ? met
                            ? `, ${hoursTarget}h target met`
                            : `, under ${hoursTarget}h target`
                          : ""
                      }`
                    : isFuture
                      ? ""
                      : ": no office visit"
                }`;

                return (
                  <td key={ci} className="h-7 p-0 text-center">
                    {interactive ? (
                      <button
                        type="button"
                        disabled={isFuture}
                        onClick={() =>
                          onSelectDay?.(isToday || isSelected ? null : dayKey)
                        }
                        aria-pressed={isSelected}
                        aria-current={isToday ? "date" : undefined}
                        aria-label={`${title}${isToday ? " (today)" : ""}${
                          isSelected ? ", open" : ""
                        }`}
                        title={title}
                        className="group mx-auto block disabled:cursor-not-allowed"
                      >
                        <span className={circleClass}>{cell.dayOfMonth}</span>
                      </button>
                    ) : (
                      <div className={circleClass} title={title}>
                        {cell.dayOfMonth}
                      </div>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1.5 flex items-center justify-center gap-1 text-[9px] text-muted">
        <span
          className="inline-block h-2.5 w-2.5 rounded-full border border-green-400/70 bg-green-500/20"
          aria-hidden
        />
        Office visit
        {interactive && <span className="ml-1">· Click a day to open it</span>}
      </p>
    </div>
  );
}
