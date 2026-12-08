/**
 * Planner feature flag. The planner UI and the /api/planner routes are on only when the
 * PLANNER_ENABLED environment variable is "true" (trimmed, case-insensitive).
 * Dev sets it to true. Prod keeps it unset until the planner is released.
 */
import { NextResponse } from "next/server";

export const PLANNER_ENABLED_ENV = "PLANNER_ENABLED";

export function isPlannerEnabled(): boolean {
  return process.env[PLANNER_ENABLED_ENV]?.trim().toLowerCase() === "true";
}

/** The response every planner user route returns while the feature is off. */
export function plannerNotFoundResponse(): NextResponse {
  return NextResponse.json({ error: "Not found" }, { status: 404 });
}

/** Returns the 404 response when the planner is off, or null when the route may continue. */
export function requirePlannerEnabled(): NextResponse | null {
  return isPlannerEnabled() ? null : plannerNotFoundResponse();
}
