/**
 * Planner preferences (privacy and notification toggles). Created lazily with defaults.
 */
import { prisma } from "../db";
import type { AlertDeliveryChannel } from "../notification-prefs";
import type { ServiceResult } from "./office-service";

export type PlannerPrefsData = {
  shareMyPlans: boolean;
  allowFollowers: boolean;
  digestEnabled: boolean;
  arrivalAlerts: boolean;
  digestChannel: AlertDeliveryChannel;
};

/**
 * Defaults match the schema defaults. digestChannel uses the existing alert channel values
 * ("app" | "teams" | "both") and starts on "app" so Teams is opt-in.
 */
export const DEFAULT_PLANNER_PREFS: PlannerPrefsData = {
  shareMyPlans: true,
  allowFollowers: true,
  digestEnabled: true,
  arrivalAlerts: true,
  digestChannel: "app",
};

const BOOLEAN_KEYS = ["shareMyPlans", "allowFollowers", "digestEnabled", "arrivalAlerts"] as const;

export function isDigestChannel(value: unknown): value is AlertDeliveryChannel {
  return value === "app" || value === "teams" || value === "both";
}

export function normalizePlannerPrefsPatch(
  input: unknown,
): { ok: true; value: Partial<PlannerPrefsData> } | { ok: false; error: string } {
  if (!input || typeof input !== "object") {
    return { ok: false, error: "Send the preferences to change" };
  }
  const source = input as Record<string, unknown>;
  const patch: Partial<PlannerPrefsData> = {};

  for (const key of BOOLEAN_KEYS) {
    if (source[key] === undefined) continue;
    if (typeof source[key] !== "boolean") {
      return { ok: false, error: `${key} must be true or false` };
    }
    patch[key] = source[key] as boolean;
  }
  if (source.digestChannel !== undefined) {
    if (!isDigestChannel(source.digestChannel)) {
      return { ok: false, error: "digestChannel must be app, teams or both" };
    }
    patch.digestChannel = source.digestChannel;
  }
  if (Object.keys(patch).length === 0) {
    return { ok: false, error: "No preference changes provided" };
  }
  return { ok: true, value: patch };
}

function toPrefs(row: {
  shareMyPlans: boolean;
  allowFollowers: boolean;
  digestEnabled: boolean;
  arrivalAlerts: boolean;
  digestChannel: string;
}): PlannerPrefsData {
  return {
    shareMyPlans: row.shareMyPlans,
    allowFollowers: row.allowFollowers,
    digestEnabled: row.digestEnabled,
    arrivalAlerts: row.arrivalAlerts,
    digestChannel: isDigestChannel(row.digestChannel)
      ? row.digestChannel
      : DEFAULT_PLANNER_PREFS.digestChannel,
  };
}

export async function getOrCreatePlannerPrefs(userId: string): Promise<PlannerPrefsData> {
  const row = await prisma.plannerPrefs.upsert({
    where: { userId },
    create: { userId, ...DEFAULT_PLANNER_PREFS },
    update: {},
  });
  return toPrefs(row);
}

/**
 * Update preferences. Turning allowFollowers off removes everyone who follows this user.
 * Returns how many follows were removed.
 */
export async function updatePlannerPrefs(
  userId: string,
  patch: unknown,
): Promise<ServiceResult<{ prefs: PlannerPrefsData; removedFollowers: number }>> {
  const normalized = normalizePlannerPrefsPatch(patch);
  if (!normalized.ok) return { ok: false, error: normalized.error, status: 400 };

  const row = await prisma.plannerPrefs.upsert({
    where: { userId },
    create: { userId, ...DEFAULT_PLANNER_PREFS, ...normalized.value },
    update: normalized.value,
  });

  let removedFollowers = 0;
  if (normalized.value.allowFollowers === false) {
    const removed = await prisma.presenceSubscription.deleteMany({
      where: { targetUserId: userId },
    });
    removedFollowers = removed.count;
  }
  return { ok: true, prefs: toPrefs(row), removedFollowers };
}
