/**
 * Pure validators for office plans (no database, no Prisma).
 * Day keys are YYYY-MM-DD, month keys are YYYY-MM, times are HH:MM in the user's timezone.
 */

export const PLAN_SLOTS = ["morning", "afternoon", "evening", "night", "custom", "any"] as const;
export type PlanSlot = (typeof PLAN_SLOTS)[number];

export const MAX_PLAN_NOTE_LENGTH = 200;
export const MAX_BULK_DAYS = 62;

const DAY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_KEY_RE = /^\d{4}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isPlanSlot(value: unknown): value is PlanSlot {
  return typeof value === "string" && (PLAN_SLOTS as readonly string[]).includes(value);
}

export function isValidMonthKey(value: unknown): value is string {
  if (typeof value !== "string" || !MONTH_KEY_RE.test(value)) return false;
  const month = Number(value.slice(5, 7));
  return month >= 1 && month <= 12;
}

export function isValidDayKey(value: unknown): value is string {
  if (typeof value !== "string" || !DAY_KEY_RE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number) as [number, number, number];
  if (month < 1 || month > 12 || day < 1) return false;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= lastDay;
}

export function isValidTimeString(value: unknown): value is string {
  return typeof value === "string" && TIME_RE.test(value);
}

export function timeToMinutes(value: string): number {
  const match = TIME_RE.exec(value);
  if (!match) return NaN;
  return Number(match[1]) * 60 + Number(match[2]);
}

/** 0 = Sunday ... 6 = Saturday, same as RecurringPlanRule.weekday and workDays. */
export function weekdayOfDayKey(dayKey: string): number {
  const [year, month, day] = dayKey.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export function isValidWeekday(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 6;
}

export function monthKeyOfDayKey(dayKey: string): string {
  return dayKey.slice(0, 7);
}

function nextMonthKey(monthKey: string): string {
  const year = Number(monthKey.slice(0, 4));
  const month = Number(monthKey.slice(5, 7));
  if (month >= 12) return `${String(year + 1).padStart(4, "0")}-01`;
  return `${String(year).padStart(4, "0")}-${String(month + 1).padStart(2, "0")}`;
}

/** The two month keys a user may edit: the month of todayKey and the one after it. */
export function editableMonthKeys(todayKey: string): [string, string] {
  const current = monthKeyOfDayKey(todayKey);
  return [current, nextMonthKey(current)];
}

export type Validation<T> = { ok: true; value: T } | { ok: false; error: string };

/**
 * A day is editable when it is today or later and falls in the current or next month
 * (months taken in the user's timezone, which is how todayKey is computed).
 */
export function validateEditableDayKey(dayKey: unknown, todayKey: string): Validation<string> {
  if (!isValidDayKey(dayKey)) {
    return { ok: false, error: "Day must be a date in YYYY-MM-DD format" };
  }
  if (dayKey < todayKey) {
    return { ok: false, error: "Past days cannot be edited" };
  }
  const months = editableMonthKeys(todayKey);
  if (!months.includes(monthKeyOfDayKey(dayKey))) {
    return { ok: false, error: "You can only plan the current and next month" };
  }
  return { ok: true, value: dayKey };
}

export function validateEditableMonthKey(monthKey: unknown, todayKey: string): Validation<string> {
  if (!isValidMonthKey(monthKey)) {
    return { ok: false, error: "Month must be in YYYY-MM format" };
  }
  if (!editableMonthKeys(todayKey).includes(monthKey)) {
    return { ok: false, error: "You can only plan the current and next month" };
  }
  return { ok: true, value: monthKey };
}

export type PlanEntryInput = {
  officeId?: unknown;
  slot?: unknown;
  startTime?: unknown;
  endTime?: unknown;
  note?: unknown;
  skip?: unknown;
};

export type ValidPlanEntry = {
  officeId: string;
  slot: PlanSlot;
  startTime: string | null;
  endTime: string | null;
  note: string | null;
  skip: boolean;
};

function emptyToNull(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (typeof value === "string" && value.trim() === "") return null;
  return typeof value === "string" ? value.trim() : value;
}

/**
 * Time range rules shared by plan entries and recurring rules.
 * - startTime and endTime are both given or both empty.
 * - Both must match HH:MM and the end must be after the start.
 * - slot "custom" needs both times.
 */
export function validateTimeRange(
  slot: PlanSlot,
  startRaw: unknown,
  endRaw: unknown,
): Validation<{ startTime: string | null; endTime: string | null }> {
  const startTime = emptyToNull(startRaw);
  const endTime = emptyToNull(endRaw);

  if (startTime === null && endTime === null) {
    if (slot === "custom") {
      return { ok: false, error: "Custom time needs a start and an end time" };
    }
    return { ok: true, value: { startTime: null, endTime: null } };
  }
  if (startTime === null || endTime === null) {
    return { ok: false, error: "Enter both a start time and an end time" };
  }
  if (!isValidTimeString(startTime) || !isValidTimeString(endTime)) {
    return { ok: false, error: "Times must be in HH:MM format (24-hour)" };
  }
  if (timeToMinutes(endTime) <= timeToMinutes(startTime)) {
    return { ok: false, error: "End time must be after start time" };
  }
  return { ok: true, value: { startTime, endTime } };
}

export function validatePlanEntry(input: PlanEntryInput): Validation<ValidPlanEntry> {
  const officeId = typeof input.officeId === "string" ? input.officeId.trim() : "";
  if (!officeId) {
    return { ok: false, error: "Choose an office" };
  }

  const skip = input.skip === true;
  if (skip) {
    return {
      ok: true,
      value: { officeId, slot: "any", startTime: null, endTime: null, note: null, skip: true },
    };
  }

  const slotRaw = input.slot === undefined || input.slot === null || input.slot === "" ? "any" : input.slot;
  if (!isPlanSlot(slotRaw)) {
    return { ok: false, error: "Slot must be morning, afternoon, evening, night, custom or any" };
  }

  const range = validateTimeRange(slotRaw, input.startTime, input.endTime);
  if (!range.ok) return range;

  let note: string | null = null;
  if (input.note !== undefined && input.note !== null) {
    if (typeof input.note !== "string") {
      return { ok: false, error: "Note must be text" };
    }
    const trimmed = input.note.trim();
    if (trimmed.length > MAX_PLAN_NOTE_LENGTH) {
      return { ok: false, error: `Note must be at most ${MAX_PLAN_NOTE_LENGTH} characters` };
    }
    note = trimmed === "" ? null : trimmed;
  }

  return {
    ok: true,
    value: {
      officeId,
      slot: slotRaw,
      startTime: range.value.startTime,
      endTime: range.value.endTime,
      note,
      skip: false,
    },
  };
}

/** Validate a list of entries for one day. One entry per office. */
export function validateDayEntries(inputs: readonly PlanEntryInput[]): Validation<ValidPlanEntry[]> {
  const entries: ValidPlanEntry[] = [];
  const seen = new Set<string>();
  for (const input of inputs) {
    const result = validatePlanEntry(input);
    if (!result.ok) return result;
    if (seen.has(result.value.officeId)) {
      return { ok: false, error: "Each office can appear once per day" };
    }
    seen.add(result.value.officeId);
    entries.push(result.value);
  }
  return { ok: true, value: entries };
}

export function validateBulkDayKeys(
  dayKeys: unknown,
  todayKey: string,
): Validation<string[]> {
  if (!Array.isArray(dayKeys) || dayKeys.length === 0) {
    return { ok: false, error: "Pick at least one day" };
  }
  const unique = Array.from(new Set(dayKeys));
  if (unique.length > MAX_BULK_DAYS) {
    return { ok: false, error: `Pick at most ${MAX_BULK_DAYS} days at a time` };
  }
  for (const dayKey of unique) {
    const check = validateEditableDayKey(dayKey, todayKey);
    if (!check.ok) {
      return { ok: false, error: `${String(dayKey)}: ${check.error}` };
    }
  }
  return { ok: true, value: (unique as string[]).sort() };
}
