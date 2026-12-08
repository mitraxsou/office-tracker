/**
 * Follow people, subscribe to locations, search colleagues, and the audience helper used by
 * the digest and arrival fanout. Privacy rules are in privacy.ts.
 */
import { prisma } from "../db";
import { DEFAULT_TIMEZONE } from "../constants";
import { getCurrentBaseOffice } from "./base-office-service";
import {
  arePlansShared,
  canBeFollowed,
  checkFollowAllowed,
} from "./privacy";
import { DEFAULT_PLANNER_PREFS, isDigestChannel } from "./prefs-service";
import type { ServiceResult } from "./office-service";

function fail(error: string, status = 400): { ok: false; error: string; status: number } {
  return { ok: false, error, status };
}

export async function followUser(
  subscriberId: string,
  targetUserId: string,
): Promise<ServiceResult<{ following: true }>> {
  const target = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: { id: true, plannerPrefs: { select: { allowFollowers: true } } },
  });
  const check = checkFollowAllowed({
    subscriberId,
    targetUserId,
    targetExists: Boolean(target),
    targetPrefs: target?.plannerPrefs ?? null,
  });
  if (!check.ok) return check;

  await prisma.presenceSubscription.upsert({
    where: { subscriberId_targetUserId: { subscriberId, targetUserId } },
    create: { subscriberId, targetUserId },
    update: {},
  });
  return { ok: true, following: true };
}

export async function unfollowUser(
  subscriberId: string,
  targetUserId: string,
): Promise<{ ok: true; removed: number }> {
  const result = await prisma.presenceSubscription.deleteMany({
    where: { subscriberId, targetUserId },
  });
  return { ok: true, removed: result.count };
}

export type FollowedPerson = {
  userId: string;
  name: string | null;
  email: string;
  /** False when the person turned off plan sharing, so their plans are hidden from you. */
  plansVisible: boolean;
};

export async function listFollowing(subscriberId: string): Promise<FollowedPerson[]> {
  const rows = await prisma.presenceSubscription.findMany({
    where: { subscriberId },
    orderBy: { createdAt: "asc" },
    select: {
      targetUser: {
        select: {
          id: true,
          name: true,
          preferredName: true,
          email: true,
          plannerPrefs: { select: { shareMyPlans: true } },
        },
      },
    },
  });
  return rows.map((row) => ({
    userId: row.targetUser.id,
    name: row.targetUser.preferredName ?? row.targetUser.name,
    email: row.targetUser.email,
    plansVisible: arePlansShared(row.targetUser.plannerPrefs),
  }));
}

export async function countFollowers(userId: string): Promise<number> {
  return prisma.presenceSubscription.count({ where: { targetUserId: userId } });
}

export async function subscribeToLocation(
  userId: string,
  locationId: string,
): Promise<ServiceResult<{ subscribed: true }>> {
  const location = await prisma.location.findFirst({
    where: { id: locationId, active: true },
    select: { id: true },
  });
  if (!location) return fail("Location not found", 404);
  await prisma.locationSubscription.upsert({
    where: { userId_locationId: { userId, locationId } },
    create: { userId, locationId },
    update: {},
  });
  return { ok: true, subscribed: true };
}

export async function unsubscribeFromLocation(
  userId: string,
  locationId: string,
): Promise<{ ok: true; removed: number }> {
  const result = await prisma.locationSubscription.deleteMany({ where: { userId, locationId } });
  return { ok: true, removed: result.count };
}

export async function listLocationSubscriptionIds(userId: string): Promise<string[]> {
  const rows = await prisma.locationSubscription.findMany({
    where: { userId },
    select: { locationId: true },
  });
  return rows.map((row) => row.locationId);
}

export type ColleagueSearchResult = {
  userId: string;
  name: string | null;
  email: string;
  following: boolean;
  /** False when the person turned followers off. The follow button should be disabled. */
  canFollow: boolean;
};

export const MIN_COLLEAGUE_QUERY_LENGTH = 2;

/** Search active users by name or email. The viewer is never in the results. */
export async function searchActiveUsers(
  viewerId: string,
  query: string,
  limit = 20,
): Promise<ColleagueSearchResult[]> {
  const q = query.trim();
  if (q.length < MIN_COLLEAGUE_QUERY_LENGTH) return [];

  const users = await prisma.user.findMany({
    where: {
      id: { not: viewerId },
      agentDeregisteredAt: null,
      OR: [
        { email: { contains: q, mode: "insensitive" } },
        { name: { contains: q, mode: "insensitive" } },
        { preferredName: { contains: q, mode: "insensitive" } },
      ],
    },
    orderBy: [{ name: "asc" }, { email: "asc" }],
    take: Math.min(Math.max(limit, 1), 50),
    select: {
      id: true,
      name: true,
      preferredName: true,
      email: true,
      plannerPrefs: { select: { allowFollowers: true } },
    },
  });
  if (users.length === 0) return [];

  const followed = await prisma.presenceSubscription.findMany({
    where: { subscriberId: viewerId, targetUserId: { in: users.map((user) => user.id) } },
    select: { targetUserId: true },
  });
  const followedIds = new Set(followed.map((row) => row.targetUserId));

  return users.map((user) => ({
    userId: user.id,
    name: user.preferredName ?? user.name,
    email: user.email,
    following: followedIds.has(user.id),
    canFollow: canBeFollowed(user.plannerPrefs),
  }));
}

/**
 * Of the given plan owners, the ones whose plans the viewer may see. The viewer's own id is
 * always included. Owners with shareMyPlans=false are dropped (followers and location
 * subscribers alike).
 */
export async function filterPlanOwnersVisibleTo(
  viewerId: string,
  ownerIds: readonly string[],
): Promise<Set<string>> {
  const visible = new Set<string>();
  const others = Array.from(new Set(ownerIds.filter((id) => id !== viewerId)));
  if (ownerIds.includes(viewerId)) visible.add(viewerId);
  if (others.length === 0) return visible;

  const hidden = await prisma.plannerPrefs.findMany({
    where: { userId: { in: others }, shareMyPlans: false },
    select: { userId: true },
  });
  const hiddenIds = new Set(hidden.map((row) => row.userId));
  for (const id of others) {
    if (!hiddenIds.has(id)) visible.add(id);
  }
  return visible;
}

export type AudienceMember = {
  userId: string;
  arrivalAlerts: boolean;
  digestEnabled: boolean;
  digestChannel: "app" | "teams" | "both";
};

export type UserAudience = {
  /** People who follow the target. */
  followers: AudienceMember[];
  /** People subscribed to any of the given locations (excluding the target). */
  locationSubscribers: AudienceMember[];
  /** Union of both, one entry per person. */
  all: AudienceMember[];
};

function toMember(
  userId: string,
  prefs: {
    arrivalAlerts: boolean;
    digestEnabled: boolean;
    digestChannel: string;
  } | null,
): AudienceMember {
  return {
    userId,
    arrivalAlerts: prefs?.arrivalAlerts ?? DEFAULT_PLANNER_PREFS.arrivalAlerts,
    digestEnabled: prefs?.digestEnabled ?? DEFAULT_PLANNER_PREFS.digestEnabled,
    digestChannel: prefs && isDigestChannel(prefs.digestChannel)
      ? prefs.digestChannel
      : DEFAULT_PLANNER_PREFS.digestChannel,
  };
}

const memberPrefsSelect = {
  select: { arrivalAlerts: true, digestEnabled: true, digestChannel: true },
} as const;

/** Users who follow `targetUserId`. Recipient preferences come with each member. */
export async function getFollowersOf(targetUserId: string): Promise<AudienceMember[]> {
  const target = await prisma.plannerPrefs.findUnique({
    where: { userId: targetUserId },
    select: { allowFollowers: true },
  });
  if (!canBeFollowed(target)) return [];

  const rows = await prisma.presenceSubscription.findMany({
    where: { targetUserId },
    select: { subscriberId: true, subscriber: { select: { plannerPrefs: memberPrefsSelect } } },
  });
  return rows.map((row) => toMember(row.subscriberId, row.subscriber.plannerPrefs));
}

/** Users subscribed to any of `locationIds`. */
export async function getLocationSubscribers(
  locationIds: readonly string[],
  excludeUserId?: string,
): Promise<AudienceMember[]> {
  if (locationIds.length === 0) return [];
  const rows = await prisma.locationSubscription.findMany({
    where: {
      locationId: { in: [...locationIds] },
      ...(excludeUserId ? { userId: { not: excludeUserId } } : {}),
    },
    select: { userId: true, user: { select: { plannerPrefs: memberPrefsSelect } } },
  });
  const members = new Map<string, AudienceMember>();
  for (const row of rows) {
    if (!members.has(row.userId)) members.set(row.userId, toMember(row.userId, row.user.plannerPrefs));
  }
  return Array.from(members.values());
}

/**
 * Followers and location subscribers of a user, for the digest and arrival fanout.
 * `locationIds` defaults to the location of the user's current base office. The caller still
 * applies the pilot gate (canNotifyPlannerUser) and the recipient preferences on each member.
 */
export async function getAudienceForUser(
  targetUserId: string,
  options: { locationIds?: readonly string[]; timezone?: string } = {},
): Promise<UserAudience> {
  let locationIds = options.locationIds;
  if (!locationIds) {
    const base = await getCurrentBaseOffice(targetUserId, options.timezone ?? DEFAULT_TIMEZONE);
    locationIds = base ? [base.locationId] : [];
  }

  const [followers, locationSubscribers] = await Promise.all([
    getFollowersOf(targetUserId),
    getLocationSubscribers(locationIds, targetUserId),
  ]);

  const union = new Map<string, AudienceMember>();
  for (const member of [...followers, ...locationSubscribers]) {
    if (!union.has(member.userId)) union.set(member.userId, member);
  }
  return { followers, locationSubscribers, all: Array.from(union.values()) };
}
