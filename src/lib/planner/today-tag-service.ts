/**
 * "Today's office" tag (DayOfficeTag). Allowed only for today in the user's timezone and only
 * when the user has presence today (a counted visit or in office now). No review step.
 */
import { prisma } from "../db";
import { DEFAULT_TIMEZONE } from "../constants";
import { dayCountsAsVisited } from "../monthly-progress";
import { dayKeyInTimezone } from "../timezone-dates";
import { getActiveOffice, type ServiceResult } from "./office-service";
import { effectivePointsPerDay } from "./office-points";

export type TodayPresence = {
  inOfficeNow: boolean;
  totalHours: number;
  liveHours: number;
};

/** Presence today: in office now, or any counted office time today (same bar as day counting). */
export function hasPresenceToday(summary: TodayPresence): boolean {
  return (
    summary.inOfficeNow ||
    dayCountsAsVisited(summary.totalHours) ||
    dayCountsAsVisited(summary.liveHours)
  );
}

export type TodayTagDeps = {
  /** Loads today's presence for the user. Defaults to getTodaySummary (same as /api/today). */
  loadPresence?: (userId: string, timezone: string) => Promise<TodayPresence>;
  now?: Date;
};

async function defaultLoadPresence(userId: string, timezone: string): Promise<TodayPresence> {
  // Imported lazily: heartbeat-service pulls in the whole heartbeat stack.
  const [{ getTodaySummary }, { getAppConfig }] = await Promise.all([
    import("../heartbeat-service"),
    import("../app-config"),
  ]);
  const config = await getAppConfig();
  const summary = await getTodaySummary(userId, timezone, config.hoursTarget);
  return {
    inOfficeNow: summary.inOfficeNow,
    totalHours: summary.totalHours,
    liveHours: summary.liveHours,
  };
}

export type TodayOfficeTag = {
  dayKey: string;
  officeId: string;
  officeName: string;
  locationName: string;
  pointsPerDay: number;
};

export async function getTodayOfficeTag(
  userId: string,
  timezone: string = DEFAULT_TIMEZONE,
  now: Date = new Date(),
): Promise<TodayOfficeTag | null> {
  const dayKey = dayKeyInTimezone(now, timezone);
  const row = await prisma.dayOfficeTag.findUnique({
    where: { userId_dayKey: { userId, dayKey } },
    select: {
      dayKey: true,
      officeId: true,
      office: {
        select: {
          name: true,
          pointsPerDay: true,
          location: { select: { name: true, pointsPerDay: true } },
        },
      },
    },
  });
  if (!row) return null;
  return {
    dayKey: row.dayKey,
    officeId: row.officeId,
    officeName: row.office.name,
    locationName: row.office.location.name,
    pointsPerDay: effectivePointsPerDay(row.office),
  };
}

/**
 * Set or change today's office. The day is always today in `timezone`, so a past or future
 * day cannot be tagged. Needs presence today.
 */
export async function setTodayOfficeTag(
  userId: string,
  officeId: string,
  timezone: string = DEFAULT_TIMEZONE,
  deps: TodayTagDeps = {},
): Promise<ServiceResult<{ dayKey: string; officeId: string }>> {
  const now = deps.now ?? new Date();
  if (typeof officeId !== "string" || officeId.trim() === "") {
    return { ok: false, error: "Choose an office", status: 400 };
  }
  const office = await getActiveOffice(officeId);
  if (!office) return { ok: false, error: "That office is not available", status: 400 };

  const loadPresence = deps.loadPresence ?? defaultLoadPresence;
  const presence = await loadPresence(userId, timezone);
  if (!hasPresenceToday(presence)) {
    return {
      ok: false,
      error: "You can set today's office after you are in the office today",
      status: 409,
    };
  }

  const dayKey = dayKeyInTimezone(now, timezone);
  await prisma.dayOfficeTag.upsert({
    where: { userId_dayKey: { userId, dayKey } },
    create: { userId, dayKey, officeId: office.id },
    update: { officeId: office.id },
  });
  return { ok: true, dayKey, officeId: office.id };
}

/** Remove today's tag so the base office applies again. */
export async function clearTodayOfficeTag(
  userId: string,
  timezone: string = DEFAULT_TIMEZONE,
  now: Date = new Date(),
): Promise<{ ok: true; removed: number }> {
  const dayKey = dayKeyInTimezone(now, timezone);
  const result = await prisma.dayOfficeTag.deleteMany({ where: { userId, dayKey } });
  return { ok: true, removed: result.count };
}
