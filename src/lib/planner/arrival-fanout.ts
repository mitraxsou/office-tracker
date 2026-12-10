/**
 * Arrival fanout: when a user is first seen in the office on a day, tell the people who follow
 * them. Called from maybeDispatchHeartbeatAlerts. Each follower is told once per target and day
 * (ArrivalDispatch is unique on subscriber, target and day). Only followers who turned arrival
 * alerts on and pass the pilot gate are told.
 */
import { prisma } from "../db";
import { DEFAULT_TIMEZONE } from "../constants";
import { createInAppNotification } from "../in-app-notifications";
import { isUserOutOfOffice } from "../out-of-office";
import { dayKeyInTimezone } from "../timezone-dates";
import { getCurrentBaseOffice } from "./base-office-service";
import { isUniqueViolation } from "./db-errors";
import { plannerNotificationsEnabled } from "./notify-gate";
import { canNotifyPlannerUser } from "./pilot-service";
import { arePlansShared } from "./privacy";
import { resolvePlansForDays } from "./recurring-service";
import { getAudienceForUser } from "./subscription-service";

export const PLANNER_ARRIVAL_TYPE = "planner_arrival";

/**
 * In-app type for one arrival. The table is unique on user, type and day, so the target id is
 * a suffix: a follower can be told about several people on the same day. Titles and
 * auto-dismiss ignore the suffix (see inAppBaseType).
 */
export function arrivalNotificationType(targetUserId: string): string {
  return `${PLANNER_ARRIVAL_TYPE}:${targetUserId}`;
}

const NAMED_SLOTS = ["morning", "afternoon", "evening", "night"] as const;

/** The planned time as text, or null when the plan has no time ("any" or no range). */
export function formatPlannedTime(entry: {
  slot: string;
  startTime: string | null;
  endTime: string | null;
}): string | null {
  if (entry.startTime && entry.endTime) return `${entry.startTime}-${entry.endTime}`;
  if ((NAMED_SLOTS as readonly string[]).includes(entry.slot)) return entry.slot;
  return null;
}

export type ArrivalOfficeSource = "tag" | "plan" | "base";

/**
 * Message for followers. The "planned:" label is used only when the office came from the plan.
 * The time part is added only when a time was planned.
 */
export function formatArrivalMessage(params: {
  name: string;
  officeName: string;
  source: ArrivalOfficeSource;
  time: string | null;
}): string {
  const office = params.source === "plan" ? `planned: ${params.officeName}` : params.officeName;
  const detail = params.time ? `${office}, ${params.time}` : office;
  return `${params.name} is in the office today (${detail})`;
}

export type ArrivalOffice = {
  officeName: string;
  source: ArrivalOfficeSource;
  time: string | null;
};

/**
 * The office to show: the day's tag, else the planned office, else the base office. When the
 * target does not share plans (shareMyPlans off), the plan is never read: no planned office and
 * no planned time, only the tag or the base office. The caller supplies the preference.
 */
export async function resolveArrivalOffice(
  targetUserId: string,
  dayKey: string,
  timezone: string,
  plansShared: boolean,
): Promise<ArrivalOffice | null> {
  const [tag, plans] = await Promise.all([
    prisma.dayOfficeTag.findUnique({
      where: { userId_dayKey: { userId: targetUserId, dayKey } },
      select: { officeId: true, office: { select: { name: true } } },
    }),
    plansShared ? resolvePlansForDays(targetUserId, [dayKey]) : Promise.resolve(null),
  ]);
  const entries = plans?.get(dayKey)?.entries ?? [];
  const tagged = tag ? entries.find((entry) => entry.officeId === tag.officeId) : undefined;
  const timedEntry = tagged ?? entries[0];
  const time = timedEntry ? formatPlannedTime(timedEntry) : null;

  if (tag) {
    return { officeName: tag.office.name, source: "tag", time };
  }

  if (entries.length > 0) {
    const office = await prisma.office.findUnique({
      where: { id: entries[0]!.officeId },
      select: { name: true },
    });
    if (office) return { officeName: office.name, source: "plan", time };
  }

  const base = await getCurrentBaseOffice(targetUserId, timezone);
  if (base) return { officeName: base.officeName, source: "base", time: null };
  return null;
}

export type ArrivalFanoutResult = {
  ok: true;
  skipped?: "disabled" | "not_today" | "out_of_office" | "no_office" | "no_followers" | "target_missing";
  followers: number;
  notified: number;
  duplicates: number;
};

const EMPTY: Omit<ArrivalFanoutResult, "skipped"> = {
  ok: true,
  followers: 0,
  notified: 0,
  duplicates: 0,
};

function skip(reason: NonNullable<ArrivalFanoutResult["skipped"]>, followers = 0): ArrivalFanoutResult {
  return { ...EMPTY, followers, skipped: reason };
}

function displayName(user: {
  name: string | null;
  preferredName: string | null;
  email: string;
}): string {
  return user.preferredName?.trim() || user.name?.trim() || user.email.split("@")[0] || "A colleague";
}

/**
 * Tell followers that the target is in the office today. Safe to call more than once for the
 * same day: ArrivalDispatch makes sure each follower is told once.
 */
export async function fanOutArrival(
  targetUserId: string,
  dayKey: string,
  timezone: string = DEFAULT_TIMEZONE,
  now: Date = new Date(),
): Promise<ArrivalFanoutResult> {
  if (!plannerNotificationsEnabled()) return skip("disabled");

  // A synced backlog can carry an older day. Only today's arrival is worth a message.
  if (dayKey !== dayKeyInTimezone(now, timezone)) return skip("not_today");

  if (await isUserOutOfOffice(targetUserId, dayKey)) return skip("out_of_office");

  const audience = await getAudienceForUser(targetUserId, { timezone });
  const candidates = audience.followers.filter(
    (member) => member.arrivalAlerts && member.userId !== targetUserId,
  );
  if (candidates.length === 0) return skip("no_followers");

  const gated: string[] = [];
  for (const member of candidates) {
    if (await canNotifyPlannerUser(member.userId)) gated.push(member.userId);
  }
  if (gated.length === 0) return skip("no_followers", candidates.length);

  const target = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: {
      name: true,
      preferredName: true,
      email: true,
      plannerPrefs: { select: { shareMyPlans: true } },
    },
  });
  if (!target) return skip("target_missing", gated.length);

  const office = await resolveArrivalOffice(
    targetUserId,
    dayKey,
    timezone,
    arePlansShared(target.plannerPrefs),
  );
  if (!office) return skip("no_office", gated.length);

  const message = formatArrivalMessage({
    name: displayName(target),
    officeName: office.officeName,
    source: office.source,
    time: office.time,
  });

  const recipients = await prisma.user.findMany({
    where: { id: { in: gated } },
    select: { id: true, timezone: true },
  });
  const timezones = new Map(recipients.map((row) => [row.id, row.timezone]));

  let notified = 0;
  let duplicates = 0;
  for (const subscriberId of gated) {
    try {
      await prisma.arrivalDispatch.create({
        data: { subscriberId, targetUserId, dayKey },
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        duplicates += 1;
        continue;
      }
      console.error("[planner] arrival dispatch failed", error);
      continue;
    }

    try {
      // The bell shows unread rows for the recipient's own today, so use their timezone.
      const recipientDayKey = dayKeyInTimezone(now, timezones.get(subscriberId) ?? timezone);
      await createInAppNotification({
        userId: subscriberId,
        type: arrivalNotificationType(targetUserId),
        dayKey: recipientDayKey,
        message,
      });
      notified += 1;
    } catch (error) {
      if (isUniqueViolation(error)) {
        duplicates += 1;
        continue;
      }
      // Release the dedupe row so a later beat can try again.
      console.error("[planner] arrival notification failed", error);
      await prisma.arrivalDispatch
        .deleteMany({ where: { subscriberId, targetUserId, dayKey } })
        .catch(() => undefined);
    }
  }

  return { ok: true, followers: gated.length, notified, duplicates };
}
