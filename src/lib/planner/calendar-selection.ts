/**
 * Pure calendar logic for the /plan page: which days and months can be edited, how a click,
 * a shift-click, a toggle click or a drag changes the selection, and how the weekday chips
 * map to day keys. No React, no database. Safe to import from client components.
 *
 * Day keys are YYYY-MM-DD, month keys are YYYY-MM, weekdays are 0 (Sunday) to 6 (Saturday).
 */
import { allDayKeysInMonth } from "../month-range";
import {
  editableMonthKeys,
  isValidDayKey,
  monthKeyOfDayKey,
  validateEditableDayKey,
  weekdayOfDayKey,
} from "./plan-validation";

export type WeekdayChip = {
  /** 0 = Sunday ... 6 = Saturday, same as RecurringPlanRule.weekday. */
  weekday: number;
  label: string;
};

/** Quick chips and go-to day chips: Monday to Friday. */
export const WEEKDAY_CHIPS: readonly WeekdayChip[] = [
  { weekday: 1, label: "Mon" },
  { weekday: 2, label: "Tue" },
  { weekday: 3, label: "Wed" },
  { weekday: 4, label: "Thu" },
  { weekday: 5, label: "Fri" },
];

/** The weekday numbers behind the "all weekdays" chip. */
export const WEEKDAY_NUMBERS: readonly number[] = WEEKDAY_CHIPS.map((chip) => chip.weekday);

const WEEKDAY_SHORT_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const WEEKDAY_LONG_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;
const MONTH_SHORT_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

export function weekdayShortName(weekday: number): string {
  return WEEKDAY_SHORT_NAMES[weekday] ?? "";
}

export function weekdayLongName(weekday: number): string {
  return WEEKDAY_LONG_NAMES[weekday] ?? "";
}

/** The chip for a weekday number, or null for Saturday and Sunday. */
export function weekdayChipFor(weekday: number): WeekdayChip | null {
  return WEEKDAY_CHIPS.find((chip) => chip.weekday === weekday) ?? null;
}

/** "Wed 9 Dec" for a valid day key, else the input unchanged. */
export function formatDayKeyShort(dayKey: string): string {
  if (!isValidDayKey(dayKey)) return dayKey;
  const month = Number(dayKey.slice(5, 7));
  const day = Number(dayKey.slice(8, 10));
  return `${weekdayShortName(weekdayOfDayKey(dayKey))} ${day} ${MONTH_SHORT_NAMES[month - 1]}`;
}

/** "Wednesday 9 December" style label for aria text. */
export function formatDayKeyLong(dayKey: string): string {
  if (!isValidDayKey(dayKey)) return dayKey;
  const month = Number(dayKey.slice(5, 7));
  const day = Number(dayKey.slice(8, 10));
  const year = dayKey.slice(0, 4);
  return `${weekdayLongName(weekdayOfDayKey(dayKey))} ${day} ${MONTH_SHORT_NAMES[month - 1]} ${year}`;
}

/** "No days selected", "1 day selected", "5 days selected". */
export function selectionSummary(count: number): string {
  if (count <= 0) return "No days selected";
  return count === 1 ? "1 day selected" : `${count} days selected`;
}

/** Add whole days to a day key (UTC arithmetic, so no timezone or DST effects). */
export function addDaysToKey(dayKey: string, delta: number): string {
  const [year, month, day] = dayKey.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(year, month - 1, day + delta));
  const y = String(date.getUTCFullYear()).padStart(4, "0");
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/* ---------------------------------------------------------------------------------------
 * Editable rules. These mirror the server rules in plan-validation.ts so the UI never offers
 * an action the API would refuse.
 * ------------------------------------------------------------------------------------ */

/** Today or later, and in the current or next month. */
export function isDayEditable(dayKey: string, todayKey: string): boolean {
  return validateEditableDayKey(dayKey, todayKey).ok;
}

export function isPastDay(dayKey: string, todayKey: string): boolean {
  return dayKey < todayKey;
}

/** Only the month of todayKey and the month after it can be edited. */
export function isMonthEditable(monthKey: string, todayKey: string): boolean {
  return editableMonthKeys(todayKey).includes(monthKey);
}

export type MonthTab = { monthKey: string; label: "This month" | "Next month" };

/** The two month switch options in order. */
export function editableMonthTabs(todayKey: string): [MonthTab, MonthTab] {
  const [current, next] = editableMonthKeys(todayKey);
  return [
    { monthKey: current, label: "This month" },
    { monthKey: next, label: "Next month" },
  ];
}

/** Keep only editable days, without duplicates, sorted. */
export function editableDayKeys(dayKeys: readonly string[], todayKey: string): string[] {
  return Array.from(new Set(dayKeys))
    .filter((dayKey) => isDayEditable(dayKey, todayKey))
    .sort();
}

/** Every editable day in a month. Empty when the month cannot be edited. */
export function editableDaysInMonth(monthKey: string, todayKey: string): string[] {
  if (!isMonthEditable(monthKey, todayKey)) return [];
  return editableDayKeys(allDayKeysInMonth(monthKey), todayKey);
}

/* ---------------------------------------------------------------------------------------
 * Selection
 * ------------------------------------------------------------------------------------ */

export type SelectionState = {
  /** Sorted day keys, all editable. */
  selected: string[];
  /** The day a shift-click or a drag measures from. */
  anchor: string | null;
};

export const EMPTY_SELECTION: SelectionState = { selected: [], anchor: null };

export type ClickModifiers = {
  /** Shift held: select the range from the anchor to the clicked day. */
  shift?: boolean;
  /** Ctrl, Cmd or the "select several days" mode: add or remove just this day. */
  toggle?: boolean;
};

/** Every day key from a to b, inclusive, in order. The order of a and b does not matter. */
export function dayKeysBetween(a: string, b: string): string[] {
  if (!isValidDayKey(a) || !isValidDayKey(b)) return [];
  const [from, to] = a <= b ? [a, b] : [b, a];
  const keys: string[] = [];
  let cursor = from;
  // 400 days is far more than the two editable months can span. Guards a bad input.
  for (let i = 0; i < 400 && cursor <= to; i++) {
    keys.push(cursor);
    cursor = addDaysToKey(cursor, 1);
  }
  return keys;
}

function withSelected(selected: readonly string[], anchor: string | null): SelectionState {
  return { selected: Array.from(new Set(selected)).sort(), anchor };
}

/**
 * A click on a day cell.
 * - Past or out of window days are ignored.
 * - Plain click selects only that day. Clicking the only selected day clears it.
 * - Shift-click selects the range from the anchor, past days in the range are dropped.
 * - Toggle click adds or removes just that day.
 */
export function applyDayClick(
  state: SelectionState,
  dayKey: string,
  todayKey: string,
  modifiers: ClickModifiers = {},
): SelectionState {
  if (!isDayEditable(dayKey, todayKey)) return state;

  if (modifiers.shift && state.anchor && isDayEditable(state.anchor, todayKey)) {
    return withSelected(
      editableDayKeys(dayKeysBetween(state.anchor, dayKey), todayKey),
      state.anchor,
    );
  }

  if (modifiers.toggle) {
    if (state.selected.includes(dayKey)) {
      const rest = state.selected.filter((key) => key !== dayKey);
      return withSelected(rest, rest.length > 0 ? rest[rest.length - 1]! : null);
    }
    return withSelected([...state.selected, dayKey], dayKey);
  }

  if (state.selected.length === 1 && state.selected[0] === dayKey) {
    return EMPTY_SELECTION;
  }
  return withSelected([dayKey], dayKey);
}

/** Drag from one cell to another selects the range between them. */
export function applyDragSelection(
  anchor: string,
  current: string,
  todayKey: string,
): SelectionState {
  if (!isDayEditable(anchor, todayKey)) return EMPTY_SELECTION;
  return withSelected(editableDayKeys(dayKeysBetween(anchor, current), todayKey), anchor);
}

/* ---------------------------------------------------------------------------------------
 * Weekday chips
 * ------------------------------------------------------------------------------------ */

/** Editable days in a month that fall on the weekday (0 to 6). */
export function weekdayChipDayKeys(monthKey: string, weekday: number, todayKey: string): string[] {
  return editableDaysInMonth(monthKey, todayKey).filter(
    (dayKey) => weekdayOfDayKey(dayKey) === weekday,
  );
}

/** Editable Monday to Friday days in a month. */
export function allWeekdayDayKeys(monthKey: string, todayKey: string): string[] {
  return editableDaysInMonth(monthKey, todayKey).filter((dayKey) =>
    WEEKDAY_NUMBERS.includes(weekdayOfDayKey(dayKey)),
  );
}

/** True when the group has days and every one of them is selected. Drives aria-pressed. */
export function isGroupSelected(selected: readonly string[], groupKeys: readonly string[]): boolean {
  return groupKeys.length > 0 && groupKeys.every((key) => selected.includes(key));
}

/**
 * A chip press. When the whole group is already selected it is removed, otherwise it is added
 * to the current selection. A group with no editable days leaves the selection unchanged.
 */
export function toggleDayGroup(state: SelectionState, groupKeys: readonly string[]): SelectionState {
  if (groupKeys.length === 0) return state;
  if (isGroupSelected(state.selected, groupKeys)) {
    const rest = state.selected.filter((key) => !groupKeys.includes(key));
    return withSelected(rest, rest.length > 0 ? rest[rest.length - 1]! : null);
  }
  return withSelected([...state.selected, ...groupKeys], groupKeys[0]!);
}

/** The month a day key belongs to, kept here so components do not import plan-validation. */
export function monthOfDay(dayKey: string): string {
  return monthKeyOfDayKey(dayKey);
}
