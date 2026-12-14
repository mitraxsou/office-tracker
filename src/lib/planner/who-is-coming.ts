/**
 * "Who is coming" for the next 7 days: the planned days of people the viewer follows and of
 * people planning to be at a location the viewer subscribed to.
 *
 * Privacy:
 * - People with shareMyPlans off are dropped (filterPlanOwnersVisibleTo).
 * - Email is returned only for people the viewer follows. Everyone else is a first name only.
 * - A person seen only through a location subscription shows only the entries at the
 *   subscribed locations, not their other offices, and only the office and coarse slot
 *   (startTime, endTime and note are null). Followers and the owner get the full detail.
 */
import { prisma } from "../db";
import { addDaysToDayKey } from "../office-schedule";
import { dayKeyInTimezone } from "../timezone-dates";
import { filterPlanOwnersVisibleTo } from "./subscription-service";
import {
  resolveDayPlan,
  type ExplicitPlanRow,
  type RecurringRuleRow,
  type ResolvedDayPlan,
} from "./resolve-plan";

export const WHO_IS_COMING_DAYS = 7;
/** Safety cap on how many people one request resolves. */
export const WHO_IS_COMING_MAX_PEOPLE = 300;

export type ComingEntry = {
  officeId: string;
  officeName: string;
  locationId: string;
  locationName: string;
  slot: string;
  startTime: string | null;
  endTime: string | null;
  note: string | null;
};

export type ComingPerson = {
  userId: string;
  /** Full name for followed people, first name only for everyone else. */
  name: string;
  /** Only present when the viewer follows this person. */
  email?: string;
  followed: boolean;
  /** explicit: planned this day, recurring: usual day. */
  source: "explicit" | "recurring";
  entries: ComingEntry[];
};

export type ComingDay = { dayKey: string; people: ComingPerson[] };

export type OfficeInfo = {
  id: string;
  name: string;
  locationId: string;
  locationName: string;
};

export type CandidateUser = {
  id: string;
  name: string | null;
  preferredName: string | null;
  email: string;
};

/** The next 7 day keys starting today in the viewer's timezone. */
export function nextDayKeys(todayKey: string, count = WHO_IS_COMING_DAYS): string[] {
  return Array.from({ length: count }, (_, index) => addDaysToDayKey(todayKey, index));
}

function displayNameOf(user: CandidateUser): string | null {
  const raw = (user.preferredName ?? user.name ?? "").trim();
  return raw === "" ? null : raw;
}

/** Name shown to the viewer. Never falls back to the email for people the viewer does not follow. */
export function nameForViewer(user: CandidateUser, followed: boolean): string {
  const full = displayNameOf(user);
  if (followed) return full ?? user.email;
  if (!full) return "A colleague";
  return full.split(/\s+/)[0] ?? "A colleague";
}

export type BuildWhoIsComingInput = {
  /** The viewer. Their own plans keep full detail. */
  viewerId?: string;
  dayKeys: readonly string[];
  followedIds: ReadonlySet<string>;
  subscribedLocationIds: ReadonlySet<string>;
  /** Owners the viewer may see (output of filterPlanOwnersVisibleTo). */
  visibleOwnerIds: ReadonlySet<string>;
  users: ReadonlyMap<string, CandidateUser>;
  offices: ReadonlyMap<string, OfficeInfo>;
  /** Resolved plan per user and day. */
  plans: ReadonlyMap<string, ReadonlyMap<string, ResolvedDayPlan>>;
};

export function buildWhoIsComing(input: BuildWhoIsComingInput): ComingDay[] {
  const days: ComingDay[] = [];
  for (const dayKey of input.dayKeys) {
    const people: ComingPerson[] = [];
    for (const [userId, byDay] of input.plans) {
      if (!input.visibleOwnerIds.has(userId)) continue;
      const user = input.users.get(userId);
      if (!user) continue;
      const plan = byDay.get(dayKey);
      if (!plan || plan.entries.length === 0) continue;
      if (plan.source !== "explicit" && plan.source !== "recurring") continue;

      const followed = input.followedIds.has(userId);
      // Times and notes only for followers and the plan owner. Location subscribers get office and slot.
      const fullDetail = followed || userId === input.viewerId;
      const entries: ComingEntry[] = [];
      for (const entry of plan.entries) {
        const office = input.offices.get(entry.officeId);
        if (!office) continue;
        if (!fullDetail && !input.subscribedLocationIds.has(office.locationId)) continue;
        entries.push({
          officeId: office.id,
          officeName: office.name,
          locationId: office.locationId,
          locationName: office.locationName,
          slot: entry.slot,
          startTime: fullDetail ? entry.startTime : null,
          endTime: fullDetail ? entry.endTime : null,
          note: fullDetail ? entry.note : null,
        });
      }
      if (entries.length === 0) continue;

      const person: ComingPerson = {
        userId,
        name: nameForViewer(user, followed),
        followed,
        source: plan.source,
        entries,
      };
      if (followed) person.email = user.email;
      people.push(person);
    }
    people.sort(
      (a, b) =>
        Number(b.followed) - Number(a.followed) ||
        a.name.localeCompare(b.name) ||
        a.userId.localeCompare(b.userId),
    );
    days.push({ dayKey, people });
  }
  return days;
}

/** Load everything and build the next-7-days list for one viewer. */
export async function loadWhoIsComing(params: {
  viewerId: string;
  timezone: string;
  now?: Date;
}): Promise<{ days: ComingDay[]; followingCount: number; subscribedLocationCount: number }> {
  const { viewerId } = params;
  const todayKey = dayKeyInTimezone(params.now ?? new Date(), params.timezone);
  const dayKeys = nextDayKeys(todayKey);

  const [follows, locationSubs] = await Promise.all([
    prisma.presenceSubscription.findMany({
      where: { subscriberId: viewerId },
      select: { targetUserId: true },
    }),
    prisma.locationSubscription.findMany({
      where: { userId: viewerId },
      select: { locationId: true },
    }),
  ]);
  const followedIds = new Set(follows.map((row) => row.targetUserId));
  const subscribedLocationIds = new Set(locationSubs.map((row) => row.locationId));

  const candidateIds = new Set<string>(followedIds);
  if (subscribedLocationIds.size > 0) {
    const locationIds = [...subscribedLocationIds];
    const [explicitAtLocations, rulesAtLocations] = await Promise.all([
      prisma.officePlan.findMany({
        where: {
          dayKey: { in: dayKeys },
          skip: false,
          userId: { not: viewerId },
          office: { locationId: { in: locationIds } },
        },
        distinct: ["userId"],
        select: { userId: true },
        take: WHO_IS_COMING_MAX_PEOPLE,
      }),
      prisma.recurringPlanRule.findMany({
        where: {
          userId: { not: viewerId },
          office: { locationId: { in: locationIds } },
        },
        distinct: ["userId"],
        select: { userId: true },
        take: WHO_IS_COMING_MAX_PEOPLE,
      }),
    ]);
    for (const row of explicitAtLocations) candidateIds.add(row.userId);
    for (const row of rulesAtLocations) candidateIds.add(row.userId);
  }
  candidateIds.delete(viewerId);

  if (candidateIds.size === 0) {
    return {
      days: dayKeys.map((dayKey) => ({ dayKey, people: [] })),
      followingCount: followedIds.size,
      subscribedLocationCount: subscribedLocationIds.size,
    };
  }

  const capped = [...candidateIds].slice(0, WHO_IS_COMING_MAX_PEOPLE);
  const visible = await filterPlanOwnersVisibleTo(viewerId, capped);
  const visibleIds = capped.filter((id) => visible.has(id));

  const [users, explicit, rules] = await Promise.all([
    prisma.user.findMany({
      where: { id: { in: visibleIds }, agentDeregisteredAt: null },
      select: { id: true, name: true, preferredName: true, email: true },
    }),
    prisma.officePlan.findMany({
      where: { userId: { in: visibleIds }, dayKey: { in: dayKeys } },
      orderBy: { createdAt: "asc" },
      select: {
        userId: true,
        dayKey: true,
        officeId: true,
        slot: true,
        startTime: true,
        endTime: true,
        note: true,
        skip: true,
      },
    }),
    prisma.recurringPlanRule.findMany({
      where: { userId: { in: visibleIds } },
      orderBy: { createdAt: "asc" },
      select: {
        userId: true,
        weekday: true,
        officeId: true,
        slot: true,
        startTime: true,
        endTime: true,
      },
    }),
  ]);

  const officeIds = new Set<string>();
  for (const row of explicit) officeIds.add(row.officeId);
  for (const row of rules) officeIds.add(row.officeId);
  const officeRows = officeIds.size
    ? await prisma.office.findMany({
        where: { id: { in: [...officeIds] } },
        select: { id: true, name: true, locationId: true, location: { select: { name: true } } },
      })
    : [];
  const offices = new Map<string, OfficeInfo>(
    officeRows.map((row) => [
      row.id,
      { id: row.id, name: row.name, locationId: row.locationId, locationName: row.location.name },
    ]),
  );

  const explicitByUser = new Map<string, ExplicitPlanRow[]>();
  for (const row of explicit) {
    const list = explicitByUser.get(row.userId) ?? [];
    list.push(row);
    explicitByUser.set(row.userId, list);
  }
  const rulesByUser = new Map<string, RecurringRuleRow[]>();
  for (const row of rules) {
    const list = rulesByUser.get(row.userId) ?? [];
    list.push(row);
    rulesByUser.set(row.userId, list);
  }

  const userMap = new Map<string, CandidateUser>(users.map((user) => [user.id, user]));
  const plans = new Map<string, Map<string, ResolvedDayPlan>>();
  for (const user of users) {
    const byDay = new Map<string, ResolvedDayPlan>();
    const userExplicit = explicitByUser.get(user.id) ?? [];
    const userRules = rulesByUser.get(user.id) ?? [];
    for (const dayKey of dayKeys) {
      byDay.set(dayKey, resolveDayPlan(dayKey, userExplicit, userRules));
    }
    plans.set(user.id, byDay);
  }

  return {
    days: buildWhoIsComing({
      viewerId,
      dayKeys,
      followedIds,
      subscribedLocationIds,
      visibleOwnerIds: visible,
      users: userMap,
      offices,
      plans,
    }),
    followingCount: followedIds.size,
    subscribedLocationCount: subscribedLocationIds.size,
  };
}
