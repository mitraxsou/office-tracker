/**
 * Pure plan resolution: explicit entries for a day win, else the recurring rules for that
 * weekday. A skip row means "not coming that day" and suppresses the recurring rules.
 */
import { weekdayOfDayKey } from "./plan-validation";

export type ResolvedPlanEntry = {
  officeId: string;
  slot: string;
  startTime: string | null;
  endTime: string | null;
  note: string | null;
};

export type ExplicitPlanRow = {
  dayKey: string;
  officeId: string;
  slot: string;
  startTime: string | null;
  endTime: string | null;
  note: string | null;
  skip: boolean;
};

export type RecurringRuleRow = {
  weekday: number;
  officeId: string;
  slot: string;
  startTime: string | null;
  endTime: string | null;
};

export type ResolvedDayPlan = {
  dayKey: string;
  /** explicit: user entries, recurring: usual day, skipped: user skipped, none: no plan. */
  source: "explicit" | "recurring" | "skipped" | "none";
  entries: ResolvedPlanEntry[];
};

export function resolveDayPlan(
  dayKey: string,
  explicitRows: readonly ExplicitPlanRow[],
  recurringRows: readonly RecurringRuleRow[],
): ResolvedDayPlan {
  const explicit = explicitRows.filter((row) => row.dayKey === dayKey);
  if (explicit.length > 0) {
    const active = explicit.filter((row) => !row.skip);
    if (active.length === 0) {
      return { dayKey, source: "skipped", entries: [] };
    }
    return {
      dayKey,
      source: "explicit",
      entries: active.map((row) => ({
        officeId: row.officeId,
        slot: row.slot,
        startTime: row.startTime,
        endTime: row.endTime,
        note: row.note,
      })),
    };
  }

  const weekday = weekdayOfDayKey(dayKey);
  const rules = recurringRows.filter((row) => row.weekday === weekday);
  if (rules.length === 0) {
    return { dayKey, source: "none", entries: [] };
  }
  return {
    dayKey,
    source: "recurring",
    entries: rules.map((row) => ({
      officeId: row.officeId,
      slot: row.slot,
      startTime: row.startTime,
      endTime: row.endTime,
      note: null,
    })),
  };
}
