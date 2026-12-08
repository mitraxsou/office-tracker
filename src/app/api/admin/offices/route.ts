import { NextResponse } from "next/server";
import { requirePlannerAdmin } from "@/lib/planner/admin-api-helpers";
import {
  badRequest,
  readJsonObject,
  readRequiredString,
  serviceFailure,
} from "@/lib/planner/api-helpers";
import { createOffice } from "@/lib/planner/office-service";

/** POST create an office under a location. Body: { locationId, name }. */
export async function POST(request: Request) {
  const auth = await requirePlannerAdmin();
  if (!auth.ok) return auth.response;

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const locationId = readRequiredString(parsed.body, "locationId");
  if (!locationId) return badRequest("Choose a location");

  const result = await createOffice({
    adminId: auth.admin.id,
    locationId,
    name: parsed.body.name,
  });
  if (!result.ok) return serviceFailure(result);
  return NextResponse.json({ ok: true, office: result.office }, { status: 201 });
}
