import { NextResponse } from "next/server";
import { requirePlannerUser } from "@/lib/planner/api-helpers";
import { listActiveLocationGroups } from "@/lib/planner/office-service";
import { listLocationSubscriptionIds } from "@/lib/planner/subscription-service";

/** GET active locations with their active offices and pointsPerDay, plus the user's subscriptions. */
export async function GET() {
  const session = await requirePlannerUser();
  if (!session.ok) return session.response;

  const [locations, subscribedLocationIds] = await Promise.all([
    listActiveLocationGroups(),
    listLocationSubscriptionIds(session.user.id),
  ]);
  return NextResponse.json({ locations, subscribedLocationIds });
}
