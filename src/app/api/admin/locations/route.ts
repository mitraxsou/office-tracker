import { NextResponse } from "next/server";
import { requirePlannerAdmin } from "@/lib/planner/admin-api-helpers";
import { readJsonObject, serviceFailure } from "@/lib/planner/api-helpers";
import { createLocation, listAllLocationsForAdmin } from "@/lib/planner/office-service";

/** GET every location (including inactive) with its offices. */
export async function GET() {
  const auth = await requirePlannerAdmin();
  if (!auth.ok) return auth.response;

  const locations = await listAllLocationsForAdmin();
  return NextResponse.json({ locations });
}

/** POST create a location. Body: { name, pointsPerDay? } (pointsPerDay is 1 to 8, default 1). */
export async function POST(request: Request) {
  const auth = await requirePlannerAdmin();
  if (!auth.ok) return auth.response;

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;

  const result = await createLocation({
    adminId: auth.admin.id,
    name: parsed.body.name,
    pointsPerDay: parsed.body.pointsPerDay,
  });
  if (!result.ok) return serviceFailure(result);
  return NextResponse.json({ ok: true, location: result.location }, { status: 201 });
}
