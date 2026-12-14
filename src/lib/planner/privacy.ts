/**
 * Pure privacy rules for the planner (no database).
 * - allowFollowers=false: nobody can follow the user, and existing follows are removed.
 * - shareMyPlans=false: the user's plans are hidden from followers and location subscribers.
 * Missing prefs mean the defaults, which allow both.
 */

export type PrivacyPrefs = {
  shareMyPlans?: boolean | null;
  allowFollowers?: boolean | null;
} | null | undefined;

export function canBeFollowed(prefs: PrivacyPrefs): boolean {
  return prefs?.allowFollowers !== false;
}

export function arePlansShared(prefs: PrivacyPrefs): boolean {
  return prefs?.shareMyPlans !== false;
}

/** The owner always sees their own plans. Everyone else needs shareMyPlans on. */
export function canViewPlans(viewerId: string, ownerId: string, ownerPrefs: PrivacyPrefs): boolean {
  if (viewerId === ownerId) return true;
  return arePlansShared(ownerPrefs);
}

export type FollowCheck =
  | { ok: true }
  | { ok: false; error: string; status: number };

export function checkFollowAllowed(params: {
  subscriberId: string;
  targetUserId: string;
  targetExists: boolean;
  targetPrefs: PrivacyPrefs;
}): FollowCheck {
  if (params.subscriberId === params.targetUserId) {
    return { ok: false, error: "You cannot follow yourself", status: 400 };
  }
  if (!params.targetExists) {
    return { ok: false, error: "User not found", status: 404 };
  }
  if (!canBeFollowed(params.targetPrefs)) {
    return { ok: false, error: "This person does not accept followers", status: 403 };
  }
  return { ok: true };
}
