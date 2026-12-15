import { prisma } from "./db";
import { loadDaySpanContext } from "./heartbeat-service";
import { laptopActiveHoursForDay } from "./laptop-active";
import { dayBoundsFromKey } from "./timezone-dates";
import {
  daySpanMsForDay,
  firstOfficeInMsForDay,
  lastOfficeOutMsForDay,
  roundHoursToMinute,
  visitCountsAsOfficeSession,
} from "./visits";
import { dayCountsAsVisited } from "./monthly-progress";
import { dayCorrectionIssueType, type UserDayDetail } from "./day-detail-types";

export { dayCorrectionIssueType, type UserDayDetail } from "./day-detail-types";

/**
 * Read-only view of one past or current day for the Today panel.
 * Uses the same day-span rules as the monthly calendar and reports.
 */
export async function getUserDayDetail(
  userId: string,
  timezone: string,
  dayKey: string,
  hoursTarget: number,
): Promise<UserDayDetail> {
  const { visits, params, laptopActiveParams } = await loadDaySpanContext(
    userId,
    dayKey,
    timezone,
    { skipMaintenance: true },
  );
  const { start, end } = dayBoundsFromKey(dayKey, timezone);

  const totalHours = daySpanMsForDay(visits, params) / (1000 * 60 * 60);
  const firstInMs = firstOfficeInMsForDay(visits, params);
  const lastOutMs = lastOfficeOutMsForDay(visits, params);
  const rounded = roundHoursToMinute(totalHours);

  const sessionVisits = visits.filter((visit) =>
    visitCountsAsOfficeSession({ startAt: visit.startAt, endAt: visit.endAt }),
  );
  const visitIds = sessionVisits.map((v) => v.id);

  const [pendingManual, openCorrections] = await Promise.all([
    prisma.manualVisitRequest.findMany({
      where: { userId, status: "open", startAt: { gte: start, lte: end } },
      orderBy: { createdAt: "desc" },
      select: { id: true, startAt: true, endAt: true, message: true, createdAt: true },
    }),
    prisma.visitCorrectionRequest.findMany({
      where: {
        userId,
        status: "open",
        OR: [
          { issueType: dayCorrectionIssueType(dayKey) },
          ...(visitIds.length > 0 ? [{ visitId: { in: visitIds } }] : []),
        ],
      },
      orderBy: { createdAt: "desc" },
      select: { id: true, message: true, createdAt: true },
    }),
  ]);

  return {
    dayKey,
    visited: dayCountsAsVisited(totalHours),
    totalHours: rounded,
    hoursTarget,
    metTarget: totalHours >= hoursTarget,
    firstCheckIn: firstInMs !== null ? new Date(firstInMs).toISOString() : null,
    lastCheckOut: lastOutMs !== null ? new Date(lastOutMs).toISOString() : null,
    laptopActiveHours: roundHoursToMinute(laptopActiveHoursForDay(laptopActiveParams)),
    visits: sessionVisits.map((v) => ({
      id: v.id,
      startAt: v.startAt.toISOString(),
      endAt: v.endAt?.toISOString() ?? null,
      source: v.source,
      ssid: v.ssid,
      endSource: v.endSource ?? null,
    })),
    pendingManualRequests: pendingManual.map((r) => ({
      id: r.id,
      startAt: r.startAt.toISOString(),
      endAt: r.endAt?.toISOString() ?? null,
      message: r.message,
      createdAt: r.createdAt.toISOString(),
    })),
    openCorrectionRequests: openCorrections.map((r) => ({
      id: r.id,
      message: r.message,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}
