/**
 * Base office per user, effective-dated. A change applies from the day it is made in the
 * user's timezone and never rewrites earlier days.
 */
import { prisma } from "../db";
import { logAuditEvent } from "../audit-log";
import { DEFAULT_TIMEZONE } from "../constants";
import {
  baseOfficeEffectiveFrom,
  currentFromHistory,
  toBaseOfficeHistory,
  type BaseOfficeEntry,
} from "./base-office-history";
import { getActiveOffice, hasActiveOffices, type ServiceResult } from "./office-service";
import { effectivePointsPerDay, OFFICE_POINTS_SELECT } from "./office-points";

export type BaseOfficeSetBy = "user" | "admin";

export type CurrentBaseOffice = {
  officeId: string;
  officeName: string;
  locationId: string;
  locationName: string;
  pointsPerDay: number;
  effectiveFrom: string;
};

/**
 * Full history ordered by effectiveFrom (then creation time). Includes offices that were
 * deactivated later, because past days still score with them. Empty for a user with none.
 */
export async function getBaseOfficeHistory(userId: string): Promise<BaseOfficeEntry[]> {
  const rows = await prisma.userBaseOffice.findMany({
    where: { userId },
    orderBy: [{ effectiveFrom: "asc" }, { createdAt: "asc" }],
    select: {
      officeId: true,
      effectiveFrom: true,
      createdAt: true,
      office: { select: OFFICE_POINTS_SELECT },
    },
  });
  return toBaseOfficeHistory(rows);
}

/** Base office history for several users at once (for reports). */
export async function getBaseOfficeHistoryForUsers(
  userIds: readonly string[],
): Promise<Map<string, BaseOfficeEntry[]>> {
  const result = new Map<string, BaseOfficeEntry[]>();
  if (userIds.length === 0) return result;
  const rows = await prisma.userBaseOffice.findMany({
    where: { userId: { in: [...userIds] } },
    orderBy: [{ effectiveFrom: "asc" }, { createdAt: "asc" }],
    select: {
      userId: true,
      officeId: true,
      effectiveFrom: true,
      createdAt: true,
      office: { select: OFFICE_POINTS_SELECT },
    },
  });
  const byUser = new Map<string, typeof rows>();
  for (const row of rows) {
    const list = byUser.get(row.userId) ?? [];
    list.push(row);
    byUser.set(row.userId, list);
  }
  for (const [userId, list] of byUser) {
    result.set(userId, toBaseOfficeHistory(list));
  }
  return result;
}

/** The base office effective today in the user's timezone, with names. Null when none. */
export async function getCurrentBaseOffice(
  userId: string,
  timezone: string = DEFAULT_TIMEZONE,
  now: Date = new Date(),
): Promise<CurrentBaseOffice | null> {
  const todayKey = baseOfficeEffectiveFrom(timezone, now);
  const rows = await prisma.userBaseOffice.findMany({
    where: { userId, effectiveFrom: { lte: todayKey } },
    orderBy: [{ effectiveFrom: "asc" }, { createdAt: "asc" }],
    select: {
      officeId: true,
      effectiveFrom: true,
      office: {
        select: {
          name: true,
          pointsPerDay: true,
          location: { select: { id: true, name: true, pointsPerDay: true } },
        },
      },
    },
  });
  const last = rows[rows.length - 1];
  if (!last) return null;
  return {
    officeId: last.officeId,
    officeName: last.office.name,
    locationId: last.office.location.id,
    locationName: last.office.location.name,
    pointsPerDay: effectivePointsPerDay(last.office),
    effectiveFrom: last.effectiveFrom,
  };
}

/** True when the user has no base office yet and at least one active office exists. */
export async function needsBaseOffice(
  userId: string,
  timezone: string = DEFAULT_TIMEZONE,
): Promise<boolean> {
  const current = await getCurrentBaseOffice(userId, timezone);
  if (current) return false;
  return hasActiveOffices();
}

/**
 * Set the user's base office from today (user timezone). If the user already set one today,
 * that row is updated so history keeps one row per day. Setting the office the user already
 * has is a no-op. The office must be active.
 */
export async function setBaseOffice(
  userId: string,
  officeId: string,
  setBy: BaseOfficeSetBy,
  actorId: string,
  timezone: string = DEFAULT_TIMEZONE,
  now: Date = new Date(),
): Promise<ServiceResult<{ changed: boolean; effectiveFrom: string }>> {
  if (typeof officeId !== "string" || officeId.trim() === "") {
    return { ok: false, error: "Choose a base office", status: 400 };
  }
  const office = await getActiveOffice(officeId);
  if (!office) {
    return { ok: false, error: "That office is not available", status: 400 };
  }

  const effectiveFrom = baseOfficeEffectiveFrom(timezone, now);
  const history = await getBaseOfficeHistory(userId);
  const current = currentFromHistory(history, effectiveFrom);
  if (current && current.officeId === office.id) {
    return { ok: true, changed: false, effectiveFrom: current.effectiveFrom };
  }

  const sameDay = await prisma.userBaseOffice.findFirst({
    where: { userId, effectiveFrom },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  if (sameDay) {
    await prisma.userBaseOffice.update({
      where: { id: sameDay.id },
      data: { officeId: office.id, setBy },
    });
  } else {
    await prisma.userBaseOffice.create({
      data: { userId, officeId: office.id, effectiveFrom, setBy },
    });
  }

  await logAuditEvent({
    actorId,
    action: "base_office_change",
    targetUserId: userId,
    details: {
      setBy,
      officeId: office.id,
      officeName: office.name,
      locationName: office.location.name,
      pointsPerDay: effectivePointsPerDay(office),
      previousOfficeId: current?.officeId ?? null,
      effectiveFrom,
    },
  });

  return { ok: true, changed: true, effectiveFrom };
}
