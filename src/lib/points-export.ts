/**
 * Points helpers for CSV exports. The exports keep their day columns as they are. A points
 * column is added only when the exported range reaches a points month (a month at or after
 * AppConfig.pointsStartMonthKey).
 */
import { prisma } from "./db";
import {
  isPointsMonth,
  pointsForDay,
  type BaseOfficeEntry,
  type OfficePointsRef,
} from "./compliance-points";
import { dayCountsAsVisited } from "./monthly-progress";
import { getBaseOfficeHistory, getBaseOfficeHistoryForUsers } from "./planner/base-office-service";
import {
  effectivePointsPerDay,
  OFFICE_POINTS_SELECT,
  type OfficeWithPoints,
} from "./planner/office-points";

export type PointsExportRange = { fromKey: string; toKey: string };

/** One user's per-day office data for a points export. */
export type UserPointsExportData = {
  baseOfficeHistory: BaseOfficeEntry[];
  dayOffices: Record<string, OfficePointsRef[]>;
};

/** True when any day of the range falls in a points month. Empty start month means never. */
export function rangeIncludesPointsMonth(
  range: PointsExportRange,
  pointsStartMonthKey: string | null | undefined,
): boolean {
  return isPointsMonth(range.toKey.slice(0, 7), pointsStartMonthKey);
}

/** Day key shifted by a number of days (UTC calendar arithmetic on a YYYY-MM-DD key). */
export function shiftDayKey(dayKey: string, days: number): string {
  const [y, m, d] = dayKey.split("-").map(Number);
  const date = new Date(Date.UTC(y, (m ?? 1) - 1, (d ?? 1) + days));
  return date.toISOString().slice(0, 10);
}

/**
 * Points cell for one day. Empty when the day is not in a points month (so day months stay
 * blank), "0" when there was no office presence, else the points the day earned.
 */
export function pointsCellForDay(
  dayKey: string,
  hours: number,
  data: UserPointsExportData,
  pointsStartMonthKey: string | null | undefined,
): string {
  if (!isPointsMonth(dayKey.slice(0, 7), pointsStartMonthKey)) return "";
  if (!dayCountsAsVisited(hours)) return "0";
  return String(pointsForDay(dayKey, data.dayOffices[dayKey], data.baseOfficeHistory));
}

function groupTags(
  tags: Array<{
    userId: string;
    dayKey: string;
    officeId: string;
    office: OfficeWithPoints;
  }>,
): Map<string, Record<string, OfficePointsRef[]>> {
  const byUser = new Map<string, Record<string, OfficePointsRef[]>>();
  for (const tag of tags) {
    const days = byUser.get(tag.userId) ?? {};
    const list = days[tag.dayKey] ?? [];
    list.push({ officeId: tag.officeId, pointsPerDay: effectivePointsPerDay(tag.office) });
    days[tag.dayKey] = list;
    byUser.set(tag.userId, days);
  }
  return byUser;
}

const tagSelect = {
  userId: true,
  dayKey: true,
  officeId: true,
  office: { select: OFFICE_POINTS_SELECT },
} as const;

/** Load base office history and day tags for one user over an export range. */
export async function loadUserPointsExportData(
  userId: string,
  range: PointsExportRange,
): Promise<UserPointsExportData> {
  const [baseOfficeHistory, tags] = await Promise.all([
    getBaseOfficeHistory(userId),
    prisma.dayOfficeTag.findMany({
      where: {
        userId,
        dayKey: { gte: shiftDayKey(range.fromKey, -1), lte: shiftDayKey(range.toKey, 1) },
      },
      select: tagSelect,
    }),
  ]);
  return { baseOfficeHistory, dayOffices: groupTags(tags).get(userId) ?? {} };
}

/** Load base office history and day tags for many users over an export range. */
export async function loadOrgPointsExportData(
  userIds: readonly string[],
  range: PointsExportRange,
): Promise<Map<string, UserPointsExportData>> {
  const [historyByUser, tags] = await Promise.all([
    getBaseOfficeHistoryForUsers(userIds),
    prisma.dayOfficeTag.findMany({
      where: {
        userId: { in: [...userIds] },
        dayKey: { gte: shiftDayKey(range.fromKey, -1), lte: shiftDayKey(range.toKey, 1) },
      },
      select: tagSelect,
    }),
  ]);
  const tagsByUser = groupTags(tags);
  const result = new Map<string, UserPointsExportData>();
  for (const userId of userIds) {
    result.set(userId, {
      baseOfficeHistory: historyByUser.get(userId) ?? [],
      dayOffices: tagsByUser.get(userId) ?? {},
    });
  }
  return result;
}
