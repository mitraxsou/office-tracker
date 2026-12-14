import { NextResponse } from "next/server";
import {
  badRequest,
  readJsonObject,
  readRequiredString,
  requirePlannerUser,
  serviceFailure,
} from "@/lib/planner/api-helpers";
import {
  listLocationSubscriptionIds,
  subscribeToLocation,
  unsubscribeFromLocation,
} from "@/lib/planner/subscription-service";

/** GET the location ids the user is subscribed to. */
export async function GET() {
  const session = await requirePlannerUser();
  if (!session.ok) return session.response;

  const locationIds = await listLocationSubscriptionIds(session.user.id);
  return NextResponse.json({ locationIds });
}

/** PUT (or POST) subscribe to a location. Body: { locationId }. Safe to repeat. */
export async function PUT(request: Request) {
  const session = await requirePlannerUser();
  if (!session.ok) return session.response;

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const locationId = readRequiredString(parsed.body, "locationId");
  if (!locationId) return badRequest("Choose a location");

  const result = await subscribeToLocation(session.user.id, locationId);
  if (!result.ok) return serviceFailure(result);
  return NextResponse.json({ ok: true, subscribed: true, locationId });
}

export const POST = PUT;

/** DELETE ?locationId=... unsubscribes from a location. */
export async function DELETE(request: Request) {
  const session = await requirePlannerUser();
  if (!session.ok) return session.response;

  const locationId = new URL(request.url).searchParams.get("locationId")?.trim();
  if (!locationId) return badRequest("Choose a location");

  const result = await unsubscribeFromLocation(session.user.id, locationId);
  return NextResponse.json({ ok: true, subscribed: false, locationId, removed: result.removed });
}
