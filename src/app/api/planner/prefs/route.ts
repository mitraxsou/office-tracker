import { NextResponse } from "next/server";
import {
  readJsonObject,
  requirePlannerUser,
  serviceFailure,
} from "@/lib/planner/api-helpers";
import { getOrCreatePlannerPrefs, updatePlannerPrefs } from "@/lib/planner/prefs-service";

/** GET the user's planner preferences (created with defaults on first read). */
export async function GET() {
  const session = await requirePlannerUser();
  if (!session.ok) return session.response;

  const prefs = await getOrCreatePlannerPrefs(session.user.id);
  return NextResponse.json({ prefs });
}

/**
 * PATCH some preferences. Body keys: shareMyPlans, allowFollowers, digestEnabled,
 * arrivalAlerts (booleans) and digestChannel ("app" | "teams" | "both").
 * Turning allowFollowers off removes current followers, reported as removedFollowers.
 */
export async function PATCH(request: Request) {
  const session = await requirePlannerUser();
  if (!session.ok) return session.response;

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;

  const result = await updatePlannerPrefs(session.user.id, parsed.body);
  if (!result.ok) return serviceFailure(result);
  return NextResponse.json({
    ok: true,
    prefs: result.prefs,
    removedFollowers: result.removedFollowers,
  });
}
