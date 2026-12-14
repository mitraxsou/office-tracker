/**
 * Per-day office plans. A day can hold several offices (one entry per office) or a single
 * skip row. Only the current and next month can be edited, and past days are read-only.
 * All validation lives in plan-validation.ts.
 */
import { prisma } from "../db";
import { dayKeyInTimezone } from "../timezone-dates";
import { allDayKeysInMonth } from "../month-range";
import { DEFAULT_TIMEZONE } from "../constants";
import {
  validateBulkDayKeys,
  validateDayEntries,
  validateEditableDayKey,
  editableMonthKeys,
  validatePlanEntry,
  isValidMonthKey,
  weekdayOfDayKey,
  type PlanEntryInput,
  type ValidPlanEntry,
} from "./plan-validation";
import type { ServiceResult } from "./office-service";
import { effectivePointsPerDay } from "./office-points";

export type PlanEntryRow = {
  id: string;
  dayKey: string;
  officeId: string;
  officeName: string;
  locationId: string;
  locationName: string;
  pointsPerDay: number;
  slot: string;
  startTime: string | null;
  endTime: string | null;
  note: string | null;
  skip: boolean;
};

function fail(error: string, status = 400): { ok: false; error: string; status: number } {
  return { ok: false, error, status };
}

function todayKeyFor(timezone: string, now: Date): string {
  return dayKeyInTimezone(now, timezone || DEFAULT_TIMEZONE);
}

const planSelect = {
  id: true,
  dayKey: true,
  officeId: true,
  slot: true,
  startTime: true,
  endTime: true,
  note: true,
  skip: true,
  office: {
    select: {
      name: true,
      pointsPerDay: true,
      location: { select: { id: true, name: true, pointsPerDay: true } },
    },
  },
} as const;

type PlanDbRow = {
  id: string;
  dayKey: string;
  officeId: string;
  slot: string;
  startTime: string | null;
  endTime: string | null;
  note: string | null;
  skip: boolean;
  office: {
    name: string;
    pointsPerDay: number | null;
    location: { id: string; name: string; pointsPerDay: number };
  };
};

function toPlanEntryRow(row: PlanDbRow): PlanEntryRow {
  return {
    id: row.id,
    dayKey: row.dayKey,
    officeId: row.officeId,
    officeName: row.office.name,
    locationId: row.office.location.id,
    locationName: row.office.location.name,
    pointsPerDay: effectivePointsPerDay(row.office),
    slot: row.slot,
    startTime: row.startTime,
    endTime: row.endTime,
    note: row.note,
    skip: row.skip,
  };
}

/** Any month can be read. Only the current and next month can be edited. */
export async function listPlanEntriesForMonth(
  userId: string,
  monthKey: string,
): Promise<ServiceResult<{ entries: PlanEntryRow[] }>> {
  if (!isValidMonthKey(monthKey)) return fail("Month must be in YYYY-MM format");
  const keys = allDayKeysInMonth(monthKey);
  const rows = await prisma.officePlan.findMany({
    where: { userId, dayKey: { gte: keys[0]!, lte: keys[keys.length - 1]! } },
    orderBy: [{ dayKey: "asc" }, { createdAt: "asc" }],
    select: planSelect,
  });
  return { ok: true, entries: rows.map(toPlanEntryRow) };
}

export async function listPlanEntriesForDays(
  userId: string,
  dayKeys: readonly string[],
): Promise<PlanEntryRow[]> {
  if (dayKeys.length === 0) return [];
  const rows = await prisma.officePlan.findMany({
    where: { userId, dayKey: { in: [...dayKeys] } },
    orderBy: [{ dayKey: "asc" }, { createdAt: "asc" }],
    select: planSelect,
  });
  return rows.map(toPlanEntryRow);
}

async function missingOfficeIds(officeIds: readonly string[]): Promise<string[]> {
  const unique = Array.from(new Set(officeIds));
  if (unique.length === 0) return [];
  const found = await prisma.office.findMany({
    where: { id: { in: unique }, active: true, location: { active: true } },
    select: { id: true },
  });
  const ok = new Set(found.map((row) => row.id));
  return unique.filter((id) => !ok.has(id));
}

function entryData(entry: ValidPlanEntry) {
  return {
    slot: entry.slot,
    startTime: entry.startTime,
    endTime: entry.endTime,
    note: entry.note,
    skip: entry.skip,
  };
}

/**
 * Write one entry for one day. A normal entry removes any skip row for that day. A skip entry
 * removes all other rows for that day so the day reads as "not coming".
 */
async function writeEntriesForDay(
  userId: string,
  dayKey: string,
  entries: readonly ValidPlanEntry[],
  mode: "merge" | "replace",
) {
  const skipEntry = entries.find((entry) => entry.skip);
  const normal = entries.filter((entry) => !entry.skip);
  const keepOfficeIds = normal.map((entry) => entry.officeId);

  await prisma.$transaction(async (tx) => {
    if (skipEntry) {
      await tx.officePlan.deleteMany({ where: { userId, dayKey } });
      await tx.officePlan.create({
        data: { userId, dayKey, officeId: skipEntry.officeId, ...entryData(skipEntry) },
      });
      return;
    }
    await tx.officePlan.deleteMany({ where: { userId, dayKey, skip: true } });
    if (mode === "replace") {
      await tx.officePlan.deleteMany({
        where: { userId, dayKey, officeId: { notIn: keepOfficeIds } },
      });
    }
    for (const entry of normal) {
      await tx.officePlan.upsert({
        where: { userId_dayKey_officeId: { userId, dayKey, officeId: entry.officeId } },
        create: { userId, dayKey, officeId: entry.officeId, ...entryData(entry) },
        update: entryData(entry),
      });
    }
  });
}

/** Add or update one office entry for a day (other offices that day are kept). */
export async function upsertPlanEntry(params: {
  userId: string;
  timezone: string;
  dayKey: string;
  entry: PlanEntryInput;
  now?: Date;
}): Promise<ServiceResult<{ entries: PlanEntryRow[] }>> {
  const now = params.now ?? new Date();
  const day = validateEditableDayKey(params.dayKey, todayKeyFor(params.timezone, now));
  if (!day.ok) return fail(day.error);
  const entry = validatePlanEntry(params.entry);
  if (!entry.ok) return fail(entry.error);

  const missing = await missingOfficeIds([entry.value.officeId]);
  if (missing.length > 0) return fail("That office is not available");

  await writeEntriesForDay(params.userId, day.value, [entry.value], "merge");
  const rows = await listPlanEntriesForDays(params.userId, [day.value]);
  return { ok: true, entries: rows };
}

/** Replace the whole day: entries not in the list are removed. An empty list clears the day. */
export async function replaceDayPlan(params: {
  userId: string;
  timezone: string;
  dayKey: string;
  entries: readonly PlanEntryInput[];
  now?: Date;
}): Promise<ServiceResult<{ entries: PlanEntryRow[] }>> {
  const now = params.now ?? new Date();
  const day = validateEditableDayKey(params.dayKey, todayKeyFor(params.timezone, now));
  if (!day.ok) return fail(day.error);

  const entries = validateDayEntries(params.entries);
  if (!entries.ok) return fail(entries.error);
  if (entries.value.some((entry) => entry.skip) && entries.value.length > 1) {
    return fail("A skipped day cannot also have office entries");
  }

  if (entries.value.length === 0) {
    await prisma.officePlan.deleteMany({ where: { userId: params.userId, dayKey: day.value } });
    return { ok: true, entries: [] };
  }

  const missing = await missingOfficeIds(entries.value.map((entry) => entry.officeId));
  if (missing.length > 0) return fail("One of those offices is not available");

  await writeEntriesForDay(params.userId, day.value, entries.value, "replace");
  const rows = await listPlanEntriesForDays(params.userId, [day.value]);
  return { ok: true, entries: rows };
}

/** Delete one office entry for a day, or every entry (including a skip row) when officeId is omitted. */
export async function deletePlanEntries(params: {
  userId: string;
  timezone: string;
  dayKey: string;
  officeId?: string;
  now?: Date;
}): Promise<ServiceResult<{ deleted: number }>> {
  const now = params.now ?? new Date();
  const day = validateEditableDayKey(params.dayKey, todayKeyFor(params.timezone, now));
  if (!day.ok) return fail(day.error);

  const result = await prisma.officePlan.deleteMany({
    where: {
      userId: params.userId,
      dayKey: day.value,
      ...(params.officeId ? { officeId: params.officeId } : {}),
    },
  });
  return { ok: true, deleted: result.count };
}

/**
 * Skip a usual (recurring) day. The skip row needs an office, so it uses the office of the
 * recurring rule for that weekday, else the user's current base office.
 */
export async function skipDay(params: {
  userId: string;
  timezone: string;
  dayKey: string;
  officeId?: string;
  now?: Date;
}): Promise<ServiceResult<{ entries: PlanEntryRow[] }>> {
  const now = params.now ?? new Date();
  const day = validateEditableDayKey(params.dayKey, todayKeyFor(params.timezone, now));
  if (!day.ok) return fail(day.error);

  let officeId = params.officeId?.trim() || "";
  if (!officeId) {
    const rule = await prisma.recurringPlanRule.findFirst({
      where: { userId: params.userId, weekday: weekdayOfDayKey(day.value) },
      orderBy: { createdAt: "asc" },
      select: { officeId: true },
    });
    officeId = rule?.officeId ?? "";
  }
  if (!officeId) {
    const base = await prisma.userBaseOffice.findFirst({
      where: { userId: params.userId, effectiveFrom: { lte: day.value } },
      orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }],
      select: { officeId: true },
    });
    officeId = base?.officeId ?? "";
  }
  if (!officeId) return fail("There is no usual day to skip. Pick an office first.");

  return upsertPlanEntry({
    userId: params.userId,
    timezone: params.timezone,
    dayKey: day.value,
    entry: { officeId, skip: true },
    now,
  });
}

/** Apply the same entry to many days. All days must be editable or nothing is written. */
export async function bulkApplyPlan(params: {
  userId: string;
  timezone: string;
  dayKeys: unknown;
  entry: PlanEntryInput;
  now?: Date;
}): Promise<ServiceResult<{ dayKeys: string[] }>> {
  const now = params.now ?? new Date();
  const days = validateBulkDayKeys(params.dayKeys, todayKeyFor(params.timezone, now));
  if (!days.ok) return fail(days.error);
  const entry = validatePlanEntry(params.entry);
  if (!entry.ok) return fail(entry.error);

  const missing = await missingOfficeIds([entry.value.officeId]);
  if (missing.length > 0) return fail("That office is not available");

  for (const dayKey of days.value) {
    await writeEntriesForDay(params.userId, dayKey, [entry.value], "merge");
  }
  return { ok: true, dayKeys: days.value };
}

/** Clear every entry on many days. Same editable rules as bulkApplyPlan. */
export async function bulkClearPlan(params: {
  userId: string;
  timezone: string;
  dayKeys: unknown;
  now?: Date;
}): Promise<ServiceResult<{ dayKeys: string[]; deleted: number }>> {
  const now = params.now ?? new Date();
  const days = validateBulkDayKeys(params.dayKeys, todayKeyFor(params.timezone, now));
  if (!days.ok) return fail(days.error);
  const result = await prisma.officePlan.deleteMany({
    where: { userId: params.userId, dayKey: { in: days.value } },
  });
  return { ok: true, dayKeys: days.value, deleted: result.count };
}

/** The two month keys (current and next) the user may edit, in the user's timezone. */
export function editableMonthKeysForUser(
  timezone: string,
  now: Date = new Date(),
): [string, string] {
  return editableMonthKeys(todayKeyFor(timezone, now));
}
