import { NextResponse } from "next/server";
import { requirePlannerAdmin } from "@/lib/planner/admin-api-helpers";
import { readJsonObject, serviceFailure } from "@/lib/planner/api-helpers";
import { deactivateOffice, updateOffice } from "@/lib/planner/office-service";

type RouteContext = { params: Promise<{ id: string }> };

/**
 * PATCH update an office. Body: any of { name, locationId, active }. For an office synced from
 * Office Presence only locationId can change (name, points and active are read-only and
 * answer 400). pointsPerDay is never editable here.
 */
export async function PATCH(request: Request, { params }: RouteContext) {
  const auth = await requirePlannerAdmin();
  if (!auth.ok) return auth.response;

  const { id } = await params;
  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;

  const result = await updateOffice({
    adminId: auth.admin.id,
    officeId: id,
    name: parsed.body.name,
    locationId: parsed.body.locationId,
    active: parsed.body.active,
    pointsPerDay: parsed.body.pointsPerDay,
  });
  if (!result.ok) return serviceFailure(result);
  return NextResponse.json({ ok: true, office: result.office });
}

/**
 * DELETE deactivates an office. An office with any history (base office, day tags, plans,
 * go-to rules) is never removed. ?hardDeleteIfUnused=true removes an office nothing references.
 */
export async function DELETE(request: Request, { params }: RouteContext) {
  const auth = await requirePlannerAdmin();
  if (!auth.ok) return auth.response;

  const { id } = await params;
  const hardDeleteIfUnused =
    new URL(request.url).searchParams.get("hardDeleteIfUnused") === "true";

  const result = await deactivateOffice({
    adminId: auth.admin.id,
    officeId: id,
    hardDeleteIfUnused,
  });
  if (!result.ok) return serviceFailure(result);
  return NextResponse.json({ ok: true, deleted: result.deleted, office: result.office });
}
