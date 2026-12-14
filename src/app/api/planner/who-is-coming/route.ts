import { NextResponse } from "next/server";
import { requirePlannerUser } from "@/lib/planner/api-helpers";
import { loadWhoIsComing } from "@/lib/planner/who-is-coming";

/**
 * GET the next 7 days of planned entries for followed people and subscribed locations.
 * Only plans the viewer is allowed to see are returned, and email is limited to followed people.
 */
export async function GET() {
  const session = await requirePlannerUser();
  if (!session.ok) return session.response;

  const result = await loadWhoIsComing({
    viewerId: session.user.id,
    timezone: session.timezone,
  });
  return NextResponse.json(result);
}
