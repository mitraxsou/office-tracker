import { NextResponse } from "next/server";
import { requirePlannerAdmin } from "@/lib/planner/admin-api-helpers";
import { readJsonObject, serviceFailure } from "@/lib/planner/api-helpers";
import { deactivateLocation, updateLocation } from "@/lib/planner/office-service";

type RouteContext = { params: Promise<{ id: string }> };

/** PATCH update a location. Body: any of { name, pointsPerDay, active }. */
export async function PATCH(request: Request, { params }: RouteContext) {
  const auth = await requirePlannerAdmin();
  if (!auth.ok) return auth.response;

  const { id } = await params;
  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;

  const result = await updateLocation({
    adminId: auth.admin.id,
    locationId: id,
    name: parsed.body.name,
    pointsPerDay: parsed.body.pointsPerDay,
    active: parsed.body.active,
  });
  if (!result.ok) return serviceFailure(result);
  return NextResponse.json({ ok: true, location: result.location });
}

/** DELETE deactivates a location. It is never removed, so base office history keeps its points. */
export async function DELETE(_request: Request, { params }: RouteContext) {
  const auth = await requirePlannerAdmin();
  if (!auth.ok) return auth.response;

  const { id } = await params;
  const result = await deactivateLocation({ adminId: auth.admin.id, locationId: id });
  if (!result.ok) return serviceFailure(result);
  return NextResponse.json({ ok: true, location: result.location });
}
