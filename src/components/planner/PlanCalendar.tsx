"use client";

import { useEffect, useMemo, useRef } from "react";
import { calendarWeeksForMonth } from "@/lib/month-range";
import {
  applyDayClick,
  applyDragSelection,
  formatDayKeyLong,
  isDayEditable,
  isPastDay,
  type SelectionState,
} from "@/lib/planner/calendar-selection";
import { pointsLabel } from "@/components/planner/planner-shared";

export type CalendarDayInfo = {
  /** explicit: planned that day, recurring: a go-to day, skipped: skipped go-to day, none: no plan. */
  source: "explicit" | "recurring" | "skipped" | "none";
  /** Office names for the day, in order. */
  officeNames: string[];
  /** Highest points value among the day's offices, or null when there is no plan. */
  points: number | null;
};

type Props = {
  monthKey: string;
  todayKey: string;
  selection: SelectionState;
  onSelectionChange: (next: SelectionState) => void;
  /** Plain click toggles a day instead of replacing the selection (for touch screens). */
  multiMode: boolean;
  /** True for months scored in points. Cells then show the points value. */
  showPoints: boolean;
  getDayInfo: (dayKey: string) => CalendarDayInfo;
};

const HEADERS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function cellClasses(params: {
  source: CalendarDayInfo["source"];
  selected: boolean;
  past: boolean;
  isToday: boolean;
  editable: boolean;
}): string {
  const base =
    "relative flex h-14 w-full min-w-0 flex-col items-start justify-between rounded-md border px-1 py-1 text-left text-xs " +
    "select-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--pwc-orange)] sm:h-16 sm:px-1.5";
  const state: string[] = [];
  if (params.source === "explicit") {
    state.push("border-[var(--pwc-orange)]/60 bg-[var(--pwc-orange)]/20");
  } else if (params.source === "recurring") {
    state.push("border-dashed border-[var(--pwc-orange)]/50 bg-[var(--pwc-orange)]/5");
  } else if (params.source === "skipped") {
    state.push("border-dashed border-[var(--border)] bg-transparent");
  } else {
    state.push("border-[var(--border)] bg-transparent");
  }
  if (params.selected) state.push("ring-2 ring-[var(--pwc-orange)] ring-offset-0");
  if (params.past) state.push("opacity-50");
  if (params.editable) state.push("cursor-pointer hover:border-[var(--pwc-orange)]");
  else state.push("cursor-default");
  if (params.isToday) state.push("font-semibold");
  return `${base} ${state.join(" ")}`;
}

function describeCell(dayKey: string, info: CalendarDayInfo, params: {
  showPoints: boolean;
  isToday: boolean;
  past: boolean;
  selected: boolean;
}): string {
  const parts = [formatDayKeyLong(dayKey)];
  if (params.isToday) parts.push("today");
  if (info.source === "explicit") parts.push(`planned at ${info.officeNames.join(" and ")}`);
  else if (info.source === "recurring") parts.push(`usual day at ${info.officeNames.join(" and ")}`);
  else if (info.source === "skipped") parts.push("skipped");
  else parts.push("no plan");
  if (params.showPoints && info.points !== null) parts.push(pointsLabel(info.points));
  if (params.past) parts.push("past day, read only");
  if (params.selected) parts.push("selected");
  return parts.join(", ");
}

/**
 * Month grid. Click selects one day, shift-click selects a range, a mouse drag selects many,
 * and Ctrl/Cmd-click (or the "select several days" mode) adds or removes single days. Past
 * days and days outside the current and next month cannot be selected.
 */
export function PlanCalendar({
  monthKey,
  todayKey,
  selection,
  onSelectionChange,
  multiMode,
  showPoints,
  getDayInfo,
}: Props) {
  const weeks = useMemo(() => calendarWeeksForMonth(monthKey, 1), [monthKey]);
  const dragAnchor = useRef<string | null>(null);
  const didDrag = useRef(false);

  useEffect(() => {
    function endDrag() {
      if (dragAnchor.current === null) return;
      dragAnchor.current = null;
      // Let the click event that follows the mouse up see the flag first.
      window.setTimeout(() => {
        didDrag.current = false;
      }, 0);
    }
    window.addEventListener("mouseup", endDrag);
    return () => window.removeEventListener("mouseup", endDrag);
  }, []);

  function handleMouseDown(event: React.MouseEvent, dayKey: string) {
    if (event.button !== 0 || event.shiftKey) return;
    if (!isDayEditable(dayKey, todayKey)) return;
    dragAnchor.current = dayKey;
    didDrag.current = false;
  }

  function handleMouseEnter(dayKey: string) {
    const anchor = dragAnchor.current;
    if (anchor === null || anchor === dayKey) return;
    didDrag.current = true;
    onSelectionChange(applyDragSelection(anchor, dayKey, todayKey));
  }

  function handleClick(event: React.MouseEvent, dayKey: string) {
    if (didDrag.current) return;
    onSelectionChange(
      applyDayClick(selection, dayKey, todayKey, {
        shift: event.shiftKey,
        toggle: event.ctrlKey || event.metaKey || multiMode,
      }),
    );
  }

  return (
    <div role="group" aria-label="Month calendar" className="w-full">
      <div className="mb-1 grid grid-cols-7 gap-1 text-center text-[11px] text-muted sm:text-xs">
        {HEADERS.map((name) => (
          <div key={name} aria-hidden="true">
            {name}
          </div>
        ))}
      </div>
      <div className="space-y-1">
        {weeks.map((week, weekIndex) => (
          <div key={weekIndex} className="grid grid-cols-7 gap-1">
            {week.map((cell, cellIndex) => {
              if (!cell.dayKey || cell.dayOfMonth === null) {
                return <div key={`blank-${cellIndex}`} aria-hidden="true" />;
              }
              const dayKey = cell.dayKey;
              const info = getDayInfo(dayKey);
              const selected = selection.selected.includes(dayKey);
              const past = isPastDay(dayKey, todayKey);
              const editable = isDayEditable(dayKey, todayKey);
              const isToday = dayKey === todayKey;
              const hasPlan = info.source === "explicit" || info.source === "recurring";
              return (
                <button
                  key={dayKey}
                  type="button"
                  aria-label={describeCell(dayKey, info, { showPoints, isToday, past, selected })}
                  aria-pressed={editable ? selected : undefined}
                  aria-disabled={editable ? undefined : true}
                  data-day={dayKey}
                  onMouseDown={(event) => handleMouseDown(event, dayKey)}
                  onMouseEnter={() => handleMouseEnter(dayKey)}
                  onClick={(event) => handleClick(event, dayKey)}
                  className={cellClasses({
                    source: info.source,
                    selected,
                    past,
                    isToday,
                    editable,
                  })}
                >
                  <span
                    className={
                      isToday
                        ? "rounded bg-[var(--pwc-orange)] px-1 text-white"
                        : info.source === "skipped"
                          ? "text-muted line-through"
                          : ""
                    }
                  >
                    {cell.dayOfMonth}
                  </span>
                  <span className="w-full min-w-0 text-[10px] leading-tight text-muted sm:text-[11px]">
                    {hasPlan && showPoints && info.points !== null ? (
                      <span className="block font-medium text-accent">{info.points} pt</span>
                    ) : null}
                    {hasPlan ? (
                      <span className="block truncate">
                        {info.source === "recurring" ? "Usual" : info.officeNames[0]}
                      </span>
                    ) : info.source === "skipped" ? (
                      <span className="block truncate">Skipped</span>
                    ) : null}
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
